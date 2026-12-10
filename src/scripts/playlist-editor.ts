import { course as systemDesign, formatDuration, watchUrl } from '../data/course';
import {
  builtInCourseId, cachePlaylistVideos, parseCourseLinks, readImportedCourse, saveEditedPlaylist, videoEntryKey,
  type ImportedCourse, type ImportedVideo,
} from './imported-courses';
import { readCachedVideoDetails, refreshCourseDetails, YouTubeDetailsError } from './course-metadata';
import { loadPlaylistVideos } from './lesson';
import { setupPlaylistDrag } from './playlist-drag';

const curatedDetails = new Map<string, { title: string; duration: number }>(
  systemDesign.lessons.map(({ videoId, title, duration }) => [videoId, { title, duration }]),
);

export function setupPlaylistEditor(
  editor: HTMLElement, course: ImportedCourse,
  beforeSave: () => void, onSave: (original: ImportedCourse, saved: ImportedCourse) => void,
  onSelect: (video: ImportedVideo, index: number) => void,
  onDetailsUpdated?: () => void,
) {
  let original = course;
  let videos = [...(original.videos ?? [])];
  const removed: { video: ImportedVideo; index: number }[] = [];
  let loadController: AbortController | undefined;
  let refreshing = false;
  let details = readCachedVideoDetails(course.id);
  let currentKey: string | undefined;
  const loadPanel = editor.querySelector<HTMLElement>('#playlist-load')!;
  const load = editor.querySelector<HTMLButtonElement>('#load-videos')!;
  const refresh = editor.querySelector<HTMLButtonElement>('#refresh-video-details')!;
  refresh.hidden = course.id === builtInCourseId;
  const preview = editor.querySelector<HTMLElement>('#load-preview')!;
  const addForm = editor.querySelector<HTMLFormElement>('#playlist-add')!;
  const links = editor.querySelector<HTMLTextAreaElement>('#playlist-links')!;
  const panel = editor.querySelector<HTMLElement>('#playlist-videos')!;
  const list = panel.querySelector('ol')!;
  const template = panel.querySelector<HTMLTemplateElement>('#playlist-edit-row')!;
  const empty = document.querySelector<HTMLElement>('#playlist-empty')!;
  const undo = document.querySelector<HTMLButtonElement>('#undo-removal')!;
  const save = editor.querySelector<HTMLButtonElement>('#save-playlist')!;
  const actions = editor.querySelector<HTMLElement>('#playlist-save-actions')!;
  const cancel = editor.querySelector<HTMLButtonElement>('#cancel-playlist')!;
  const error = editor.querySelector<HTMLElement>('#playlist-edit-error')!;
  const status = editor.querySelector<HTMLElement>('#playlist-edit-status')!;

  function reset() {
    original = readImportedCourse(course.id) ?? original;
    videos = [...(original.videos ?? [])];
    removed.length = 0;
    details = readCachedVideoDetails(course.id);
    links.value = '';
    clearError();
    status.textContent = '';
    render();
  }
  cancel.addEventListener('click', () => {
    loadController?.abort();
    loadController = undefined;
    preview.hidden = true;
    load.disabled = false;
    reset();
    links.focus();
  });

  function showError(message: string, invalidLinks = false) {
    if (invalidLinks) links.after(error);
    else status.before(error);
    error.textContent = message;
    error.hidden = false;
    if (invalidLinks) {
      links.setAttribute('aria-invalid', 'true');
      links.focus({ preventScroll: true });
      links.parentElement?.scrollIntoView({ block: 'nearest' });
    }
  }

  function clearError() {
    error.hidden = true;
    links.removeAttribute('aria-invalid');
  }

  function move(index: number, next: number) {
    if (index === next || next < 0 || next >= videos.length) return;
    const [video] = videos.splice(index, 1);
    videos.splice(next, 0, video);
    render();
    list.children[next].querySelector<HTMLButtonElement>('[data-drag-handle]')!.focus();
    status.textContent = `Video moved to position ${next + 1}.`;
  }

  setupPlaylistDrag(list, move);

  function updateCurrent(key?: string) {
    currentKey = key;
    for (const [index, row] of Array.from(list.children).entries()) {
      const select = row.querySelector<HTMLButtonElement>('[data-select-video]')!;
      if (videoEntryKey(videos[index]) === key) select.setAttribute('aria-current', 'true');
      else select.removeAttribute('aria-current');
    }
  }

  function render() {
    const ready = original.videos !== undefined;
    refresh.disabled = refreshing || Boolean(loadController) || original.videos?.length === 0;
    load.disabled = refreshing || Boolean(loadController);
    loadPanel.hidden = ready;
    addForm.hidden = panel.hidden = !ready;
    empty.hidden = videos.length > 0;
    editor.querySelector<HTMLElement>('#reorder-hint')!.hidden = videos.length < 2;
    undo.hidden = removed.length === 0;
    save.disabled = !ready || original.videos?.map(videoEntryKey).join(',') === videos.map(videoEntryKey).join(',');
    actions.hidden = !ready;
    list.replaceChildren(...videos.map((video, index) => {
      const row = document.importNode(template.content, true);
      const label = `Video ${index + 1}`;
      const metadata = details.get(video.videoId);
      const curated = curatedDetails.get(video.videoId);
      const title = video.title ?? metadata?.title ?? curated?.title ?? label;
      const duration = video.duration ?? metadata?.duration ?? curated?.duration;
      const source = row.querySelector<HTMLAnchorElement>('[data-source-link]')!;
      const runtime = row.querySelector<HTMLTimeElement>('[data-video-duration]')!;
      const availability = row.querySelector<HTMLElement>('[data-video-status]')!;
      const handle = row.querySelector<HTMLButtonElement>('[data-drag-handle]')!;
      const select = row.querySelector<HTMLButtonElement>('[data-select-video]')!;
      const remove = row.querySelector<HTMLButtonElement>('[data-remove-video]')!;
      select.textContent = title;
      source.href = watchUrl(video.videoId);
      source.setAttribute('aria-label', `Open ${title} on YouTube`);
      if (duration) {
        runtime.dateTime = `PT${duration}S`;
        runtime.textContent = formatDuration(duration);
        runtime.hidden = false;
      }
      if (metadata?.availability === 'unavailable' || metadata?.availability === 'youtube-only') {
        availability.textContent = metadata.availability === 'unavailable' ? 'Unavailable on YouTube' : 'YouTube only';
        availability.hidden = false;
      }
      handle.setAttribute('aria-label', `Reorder ${title}`);
      handle.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
      handle.disabled = videos.length < 2;
      remove.setAttribute('aria-label', `Remove ${title}`);
      remove.title = `Remove ${title}`;
      handle.title = `Reorder ${title}`;
      select.addEventListener('click', () => {
        const saved = original.videos?.findIndex((item) => videoEntryKey(item) === videoEntryKey(video)) ?? -1;
        if (saved < 0) status.textContent = 'Save changes to play this video.';
        else onSelect(video, saved);
      });
      handle.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          move(index, index + (event.key === 'ArrowUp' ? -1 : 1));
        }
      });
      remove.addEventListener('click', () => {
        removed.push({ video, index });
        videos.splice(index, 1);
        render();
        undo.focus();
        status.textContent = `Removed ${label.toLowerCase()}.`;
      });
      return row;
    }));
    updateCurrent(currentKey);
  }

  function addVideos() {
    const parsed = parseCourseLinks(links.value);
    if ('error' in parsed || parsed.source.kind !== 'videos') {
      showError('error' in parsed ? parsed.error : 'Enter individual YouTube video links, one per line.', true);
      return false;
    }
    const existing = new Set(videos.map((video) => video.videoId));
    if (parsed.source.videos.some((video) => existing.has(video.videoId))) {
      showError('One of those videos is already in the playlist.', true);
      return false;
    }

    for (const video of parsed.source.videos) {
      const originalIndex = removed.findIndex(({ video: entry }) => entry.videoId === video.videoId);
      const restored = originalIndex >= 0 ? removed.splice(originalIndex, 1)[0].video : video;
      videos.push(restored);
    }
    const count = parsed.source.videos.length;
    links.value = '';
    clearError();
    render();
    status.textContent = `Added ${count} ${count === 1 ? 'video' : 'videos'}.`;
    return true;
  }

  links.addEventListener('input', clearError);
  addForm.addEventListener('submit', (event) => {
    event.preventDefault();
    addVideos();
  });

  undo.addEventListener('click', () => {
    const entry = removed.pop();
    if (!entry) return;
    const index = Math.min(entry.index, videos.length);
    videos.splice(index, 0, entry.video);
    render();
    if (undo.hidden) list.children[index].querySelector<HTMLButtonElement>('[data-remove-video]')!.focus();
    status.textContent = `Video restored at position ${index + 1}.`;
  });

  load.addEventListener('click', async () => {
    if (original.kind !== 'playlist' || loadController || refreshing) return;
    const controller = new AbortController();
    loadController = controller;
    const playlistId = original.playlistId;
    clearError();
    load.disabled = true;
    refresh.disabled = true;
    status.textContent = 'Loading videos from YouTube…';
    try {
      let cached: ImportedCourse | undefined;
      try {
        cached = (await refreshCourseDetails(original, { signal: controller.signal })).course;
      } catch {
        if (controller.signal.aborted) return;
        preview.hidden = false;
        const ids = await loadPlaylistVideos(playlistId, preview, controller.signal);
        cached = cachePlaylistVideos(course.id, playlistId, ids);
      }
      if (!cached?.videos) throw new Error('No playlist videos available');
      original = cached;
      videos = [...cached.videos];
      details = readCachedVideoDetails(course.id);
      render();
      onDetailsUpdated?.();
      links.focus();
      status.textContent = `Loaded ${videos.length} videos.`;
    } catch {
      if (controller.signal.aborted) return;
      showError('The playlist couldn’t be loaded. Check that the YouTube playlist is accessible and try again.');
      status.textContent = '';
      load.focus();
    } finally {
      if (loadController === controller) {
        loadController = undefined;
        preview.hidden = true;
        render();
        if (!loadPanel.hidden) load.focus();
      }
    }
  });

  refresh.addEventListener('click', async () => {
    if (refreshing || loadController) return;
    const saved = readImportedCourse(course.id) ?? original;
    refreshing = true;
    refresh.disabled = true;
    load.disabled = true;
    clearError();
    status.textContent = 'Refreshing video details…';
    try {
      const result = await refreshCourseDetails(saved);
      if (!original.videos && result.course.videos) {
        original = result.course;
        videos = [...original.videos ?? []];
      }
      details = readCachedVideoDetails(course.id);
      onDetailsUpdated?.();
      const unavailable = result.videos.filter((video) => video.availability === 'unavailable').length;
      status.textContent = unavailable ? `Video details refreshed. ${unavailable} ${unavailable === 1 ? 'video is' : 'videos are'} unavailable.`
        : 'Video details refreshed.';
    } catch (failure) {
      status.textContent = '';
      if (failure instanceof YouTubeDetailsError && failure.needsSetup) {
        const next = original.kind === 'playlist' && !original.videos ? ' Use Load videos to open the playlist.' : '';
        status.textContent = `${failure.message}${next}`;
      } else {
        showError(failure instanceof Error ? failure.message : 'YouTube details couldn’t be refreshed.');
      }
    } finally {
      refreshing = false;
      render();
    }
  });

  save.addEventListener('click', () => {
    if (links.value.trim() && !addVideos()) return;
    try {
      beforeSave();
      if (!saveEditedPlaylist(original, videos)) {
        showError('This playlist changed in another tab. Reopen the editor to load the latest version.');
        return;
      }
      const saved = readImportedCourse(original.id)!;
      onSave(original, saved);
      reset();
      status.textContent = 'Playlist changes saved.';
    } catch {
      showError('The changes couldn’t be saved. Check that browser storage is available and try again.');
    }
  });

  render();
  editor.hidden = false;
  return {
    updateCurrent,
    refreshFromStorage() {
      if (save.disabled && !loadController && !links.value.trim()) reset();
    },
  };
}
