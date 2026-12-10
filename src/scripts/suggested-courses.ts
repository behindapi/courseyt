import { builtInPlaylistId, suggestedCourses } from '../data/suggested-courses';
import { builtInCoursePath, readImportedCourses, saveImportedCourse } from './imported-courses';
import { libraryStorageKey, readLibrary } from './library-preferences';
import { profileStorage, profileStorageKey } from './profile-storage';
import { readUsername } from './username';

type Suggestion = (typeof suggestedCourses)[number];
const suggestionsByPlaylist = new Map(suggestedCourses.map((suggestion) => [suggestion.playlistId, suggestion]));

function readSuggestedLibrary() {
  const library = readLibrary();
  const idsByPlaylist = new Map<string, string[]>([[builtInPlaylistId, [builtInCoursePath]]]);

  for (const course of readImportedCourses()) {
    const playlist = course.kind === 'playlist' ? course.playlistId : course.sourcePlaylistId;
    if (!playlist) continue;
    const ids = idsByPlaylist.get(playlist);
    if (ids) ids.push(course.id);
    else idsByPlaylist.set(playlist, [course.id]);
  }

  function match(playlistId: string) {
    const ids = idsByPlaylist.get(playlistId) ?? [];
    const active = ids.find((id) => !library.removed.includes(id) && !(id === builtInCoursePath && library.builtInDeleted));
    return { active, removed: active ? undefined : ids[0] };
  }

  return { library, match };
}

async function addSuggestedCourse(suggestion: Suggestion) {
  function add() {
    if (!readUsername()) throw new Error('No active profile');
    const { library, match } = readSuggestedLibrary();
    const { active, removed } = match(suggestion.playlistId);
    if (active) return;
    if (removed) {
      profileStorage.setItem(libraryStorageKey, JSON.stringify({
        ...library,
        removed: library.removed.filter((id) => id !== removed),
        builtInDeleted: removed === builtInCoursePath ? false : library.builtInDeleted,
      }));
    } else {
      saveImportedCourse(suggestion.title, { kind: 'playlist', playlistId: suggestion.playlistId });
    }
  }

  if (navigator.locks) await navigator.locks.request(profileStorageKey(libraryStorageKey), add);
  else add();
}

export function setupSuggestedCourses(section: HTMLElement, { defer = false } = {}) {
  const status = section.querySelector<HTMLElement>('[data-suggested-status]')!;
  const guest = section.querySelector<HTMLElement>('[data-suggested-guest]')!;
  const controls = [...section.querySelectorAll<HTMLButtonElement>('[data-suggested-add]')].flatMap((button) => {
    const suggestion = suggestionsByPlaylist.get(button.dataset.suggestedAdd ?? '');
    return suggestion ? [{ button, suggestion }] : [];
  });
  const selected = new Set<Suggestion>();
  let busy = false;

  function refresh() {
    const hasProfile = Boolean(readUsername());
    guest.hidden = hasProfile;
    const { match } = readSuggestedLibrary();
    for (const { button, suggestion } of controls) {
      const { active, removed } = match(suggestion.playlistId);
      if (active) selected.delete(suggestion);
      const checked = Boolean(active || selected.has(suggestion));
      const label = active ? `${suggestion.title} is in your library`
        : defer ? `Select ${suggestion.title}`
        : removed ? `Restore ${suggestion.title} to your library` : `Add ${suggestion.title} to your library`;
      button.hidden = !hasProfile;
      button.setAttribute('aria-disabled', String(busy || Boolean(active)));
      button.setAttribute('aria-label', label);
      button.title = label;
      if (defer) button.setAttribute('aria-pressed', String(checked));
      button.querySelector<HTMLElement>('[data-suggested-plus]')!.hidden = checked;
      button.querySelector<HTMLElement>('[data-suggested-check]')!.hidden = !checked;
    }
  }

  function setBusy(value: boolean) {
    busy = value;
    refresh();
  }

  async function saveSelection() {
    setBusy(true);
    try {
      for (const suggestion of selected) {
        await addSuggestedCourse(suggestion);
        selected.delete(suggestion);
      }
      return true;
    } catch {
      status.textContent = 'Some selected courses couldn’t be added. Try again.';
      return false;
    } finally {
      setBusy(false);
    }
  }

  for (const { button, suggestion } of controls) {
    button.addEventListener('click', async () => {
      if (button.getAttribute('aria-disabled') === 'true') return;
      if (defer) {
        if (!selected.delete(suggestion)) selected.add(suggestion);
        refresh();
        return;
      }
      setBusy(true);
      try {
        await addSuggestedCourse(suggestion);
        status.textContent = `${suggestion.title} is in your library.`;
      } catch {
        status.textContent = 'The course couldn’t be added. Try again.';
      } finally {
        setBusy(false);
      }
    });
  }

  window.addEventListener('storage', refresh);
  window.addEventListener('pageshow', refresh);
  refresh();
  return { saveSelection, setBusy };
}
