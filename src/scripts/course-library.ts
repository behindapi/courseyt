import { course as systemDesign } from '../data/course';
import { importedCardDetails } from './course-card-details';
import { deleteCourseCover, loadVideoCover, setupCoverPicker } from './course-covers';
import { deleteCourseMetadata, importDetailsNotice, refreshCourseDetails, YouTubeDetailsError } from './course-metadata';
import { builtInCourseId, deleteImportedCourse, importedCourseEntry, importedCourseUrl, playlistWatchUrl, readImportedCourse, readImportedCourses, type ImportedCourse } from './imported-courses';
import { setupPlaylistDrag } from './playlist-drag';
import { readCourseProgress } from './progress';
import { readUsername } from './username';

const storageKey = 'courseyt.library';

function readLibrary() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    const keys = (list: unknown) => Array.isArray(list) ? list.filter((key): key is string => typeof key === 'string') : [];
    return { order: keys(value?.order), removed: keys(value?.removed), builtInDeleted: value?.builtInDeleted === true };
  } catch {
    return { order: [] as string[], removed: [] as string[], builtInDeleted: false };
  }
}

function renderCourseProgress(row: HTMLElement, completed: number, total?: number) {
  const bar = row.querySelector<HTMLProgressElement>('[data-card-progress]')!;
  const label = row.querySelector<HTMLElement>('[data-progress-label]')!;
  const finished = Boolean(total && completed === total);
  row.classList.toggle('course-completed', finished);
  bar.max = total || 1;
  if (total === undefined) bar.removeAttribute('value');
  else bar.value = completed;
  const count = total === undefined ? 'Video count unavailable' : total === 0 ? 'No videos' :
    `${completed} of ${total} ${total === 1 ? 'video' : 'videos'} complete`;
  label.textContent = finished ? `Completed · ${count}` : count;
  bar.setAttribute('aria-label', label.textContent);
}

function renderImportedCard(row: HTMLElement, course: ImportedCourse, { updateCover = true } = {}) {
  const entry = importedCourseEntry(course);
  const { topic, summary, meta } = importedCardDetails(course);
  const link = row.querySelector<HTMLAnchorElement>('[data-imported-course]')!;
  link.href = entry.path;
  link.setAttribute('aria-label', `${course.title} ${entry.action}`);
  row.querySelector('[data-imported-title]')!.textContent = course.title;
  row.querySelector('[data-imported-topic]')!.textContent = topic;
  row.querySelector('[data-imported-meta]')!.textContent = meta;
  row.querySelector('[data-imported-action]')!.textContent = entry.action;
  renderCourseProgress(row, entry.completed, entry.total);
  const description = row.querySelector<HTMLElement>('[data-imported-summary]')!;
  description.textContent = summary;
  description.hidden = !summary;
  const playlistId = course.kind === 'playlist' ? course.playlistId : course.sourcePlaylistId;
  const playlistLink = row.querySelector<HTMLAnchorElement>('[data-course-playlist]')!;
  playlistLink.hidden = !playlistId;
  if (playlistId) playlistLink.href = playlistWatchUrl(playlistId);
  else playlistLink.removeAttribute('href');
  if (updateCover) {
    const defaultCover = row.querySelector<HTMLImageElement>('[data-default-imported-cover]')!;
    void loadVideoCover(defaultCover, course.videos?.[0]?.videoId);
  }
}

function setupDetailsRefresh(row: HTMLElement, id: string, title: string) {
  const button = row.querySelector<HTMLButtonElement>('[data-refresh-course-details]')!;
  const status = row.querySelector<HTMLElement>('[data-details-status]')!;
  button.setAttribute('aria-label', `Refresh details for ${title}`);
  button.title = `Refresh details for ${title}`;
  button.addEventListener('click', async () => {
    if (button.hasAttribute('aria-disabled')) return;
    const course = readImportedCourse(id);
    if (!course) return;
    button.setAttribute('aria-disabled', 'true');
    status.textContent = 'Loading course details…';
    try {
      const result = await refreshCourseDetails(course, { includeCover: false });
      renderImportedCard(row, result.course, { updateCover: false });
      status.textContent = result.videos.some((video) => video.title || video.duration)
        ? 'Course details updated.'
        : 'YouTube returned no video details for this course.';
    } catch (error) {
      status.textContent = error instanceof YouTubeDetailsError
        ? error.message
        : 'Course details couldn’t be refreshed. Try again.';
    } finally {
      button.removeAttribute('aria-disabled');
    }
  });
}

export function setupCourseLibrary() {
  const list = document.querySelector<HTMLOListElement>('#course-list')!;
  const builtIn = list.querySelector<HTMLElement>('[data-course-id]')!;
  const builtInId = builtIn.dataset.courseId!;
  const builtInLink = builtIn.querySelector<HTMLAnchorElement>('[data-course-lessons]')!;
  const builtInTitle = builtInLink.querySelector('h2')!.textContent!;
  const builtInImage = builtIn.querySelector<HTMLImageElement>('[data-cover-key]')!;
  const template = document.querySelector<HTMLTemplateElement>('#imported-course-card')!;
  const removedSection = document.querySelector<HTMLElement>('#recently-removed')!;
  const removedList = removedSection.querySelector('ul')!;
  const removedTemplate = removedSection.querySelector<HTMLTemplateElement>('#removed-course')!;
  const status = document.querySelector<HTMLElement>('#library-status')!;
  const orderHelp = document.querySelector<HTMLElement>('#course-order-help')!;
  const empty = document.querySelector<HTMLElement>('#empty-library')!;
  const bindCoverPicker = setupCoverPicker(document.querySelector<HTMLDialogElement>('#cover-picker')!);
  const profile = document.querySelector<HTMLElement>('#catalog-profile')!;
  const greeting = document.querySelector<HTMLElement>('#greeting')!;
  const importLink = document.querySelector<HTMLAnchorElement>('.course-import-link')!;
  const records = new Map([[builtInId, { title: builtInTitle, row: builtIn }]]);
  const deleting = new Set<string>();
  let preferences = readLibrary();
  let visible: string[] = [];

  function commit(next: typeof preferences) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      preferences = next;
      return true;
    } catch {
      status.textContent = 'The library change couldn’t be saved in this browser.';
      return false;
    }
  }

  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= visible.length) return;
    const reordered = [...visible];
    const [id] = reordered.splice(from, 1);
    reordered.splice(to, 0, id);
    const positions = reordered.values();
    const order = preferences.order.map((key) => visible.includes(key) ? positions.next().value! : key);
    if (!commit({ ...preferences, order })) return;

    renderOrder();
    records.get(id)?.row.querySelector<HTMLButtonElement>('[data-drag-handle]')?.focus();
    status.textContent = `Course moved to position ${to + 1}.`;
  }

  function setupControls(row: HTMLElement, id: string, title: string, image: HTMLImageElement, coverKey: string) {
    const controls = row.querySelector<HTMLElement>('[data-course-controls]')!;
    const handle = controls.querySelector<HTMLButtonElement>('[data-drag-handle]')!;
    const remove = controls.querySelector<HTMLButtonElement>('[data-remove-course]')!;
    const changeCover = controls.querySelector<HTMLButtonElement>('[data-cover-change]')!;
    const coverStatus = controls.querySelector<HTMLElement>('[data-cover-status]')!;
    const label = id === builtInId ? `Hide ${title}` : `Remove ${title}`;
    for (const [button, name] of [[handle, `Reorder ${title}`], [remove, label],
      [changeCover, `Edit cover for ${title}`]] as const) {
      button.setAttribute('aria-label', name);
      button.title = name;
    }

    handle.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const index = visible.indexOf(id);
      move(index, index + (event.key === 'ArrowUp' ? -1 : 1));
    });
    remove.addEventListener('click', () => {
      const index = visible.indexOf(id);
      if (!commit({ ...preferences, removed: [...preferences.removed, id] })) return;
      renderOrder();
      const next = records.get(visible[Math.min(index, visible.length - 1)])?.row.querySelector('a');
      const restore = Array.from(removedList.querySelectorAll<HTMLButtonElement>('[data-restore-course]'))
        .find((button) => button.dataset.restoreCourse === id);
      (next ?? restore)?.focus();
      status.textContent = `${title} moved to Recently removed.`;
    });

    controls.hidden = false;
    handle.hidden = changeCover.hidden = remove.hidden = false;
    bindCoverPicker(changeCover, image, coverKey, coverStatus);
  }

  function renderOrder() {
    preferences.order = [...new Set([...preferences.order, ...records.keys()])]
      .filter((id) => records.has(id) && (id !== builtInId || !preferences.builtInDeleted));
    visible = preferences.order.filter((id) => !preferences.removed.includes(id));
    list.replaceChildren(...visible.map((id) => records.get(id)!.row));
    empty.hidden = visible.length > 0;
    orderHelp.hidden = visible.length < 2;

    const removed = preferences.order.filter((id) => preferences.removed.includes(id));
    removedSection.hidden = removed.length === 0;
    removedList.replaceChildren(...removed.map((id) => {
      const { title, row } = records.get(id)!;
      const item = document.importNode(removedTemplate.content, true);
      const restore = item.querySelector<HTMLButtonElement>('[data-restore-course]')!;
      const remove = item.querySelector<HTMLButtonElement>('[data-delete-course]')!;
      item.querySelector('[data-removed-title]')!.textContent = title;
      restore.dataset.restoreCourse = id;
      restore.setAttribute('aria-label', `Restore ${title}`);
      restore.title = 'Restore course';
      remove.setAttribute('aria-label', `Permanently delete ${title}`);
      remove.title = 'Permanently delete course';
      remove.disabled = restore.disabled = deleting.has(id);
      restore.addEventListener('click', () => {
        if (!commit({ ...preferences, removed: preferences.removed.filter((key) => key !== id) })) return;
        renderOrder();
        row.querySelector('a')?.focus();
        status.textContent = `${title} restored to the library.`;
      });
      remove.addEventListener('click', async () => {
        const builtInCourse = id === builtInId;
        const message = builtInCourse
          ? `Permanently remove “${title}” from this browser’s library?`
          : `Permanently delete “${title}” and its saved progress and custom cover from this browser?`;
        if (!window.confirm(`${message}\n\nThis action cannot be undone.`)) return;
        if (!builtInCourse) {
          deleting.add(id);
          remove.disabled = restore.disabled = true;
          try {
            await deleteCourseCover(importedCourseUrl(id));
            deleteCourseMetadata(id);
            deleteImportedCourse(id);
          } catch {
            status.textContent = 'The course couldn’t be deleted. Try again.';
            remove.disabled = restore.disabled = false;
            remove.focus();
            return;
          } finally {
            deleting.delete(id);
          }
        }
        const latest = readLibrary();
        const saved = commit({
          order: latest.order.filter((key) => key !== id),
          removed: latest.removed.filter((key) => key !== id),
          builtInDeleted: latest.builtInDeleted || builtInCourse,
        });
        if (builtInCourse && !saved) return;
        refresh();
        (removedList.querySelector<HTMLButtonElement>('[data-restore-course]:enabled') ?? importLink).focus();
        status.textContent = builtInCourse ? `${title} removed from your library.` : `${title} permanently deleted.`;
      });
      return item;
    }));
  }

  function refresh() {
    preferences = readLibrary();
    const username = readUsername();
    profile.hidden = !username;
    greeting.textContent = username ? `Welcome, ${username}` : '';

    const lessons: { path: string; progressKey: string }[] = JSON.parse(builtInLink.dataset.courseLessons!);
    const progress = lessons.map((lesson) => ({ ...lesson, saved: readCourseProgress(lesson.progressKey) }));
    const completed = progress.filter((lesson) => lesson.saved === 'completed').length;
    const allComplete = completed === lessons.length;
    const current = progress.find((lesson) => typeof lesson.saved === 'number' && lesson.saved > 0);
    builtInLink.href = (current ?? progress.find((lesson) => lesson.saved !== 'completed'))?.path ?? lessons[0].path;
    renderCourseProgress(builtIn, completed, lessons.length);
    builtInLink.querySelector('[data-course-action]')!.textContent = allComplete ? 'Replay course' : completed || current ? 'Continue course' : 'Open course';
    const editedBuiltIn = readImportedCourse(builtInCourseId);
    if (editedBuiltIn) {
      const entry = importedCourseEntry(editedBuiltIn);
      builtInLink.href = entry.path;
      builtInLink.querySelector('[data-course-action]')!.textContent = entry.action;
      renderCourseProgress(builtIn, entry.completed, entry.total);
    }

    const imports = readImportedCourses();
    const currentIds = new Set([builtInId, ...imports.map((course) => course.id)]);
    for (const [id, { row }] of records) {
      if (currentIds.has(id)) continue;
      for (const image of row.querySelectorAll<HTMLImageElement>('[data-imported-cover], [data-default-imported-cover]')) {
        if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src);
      }
      records.delete(id);
    }
    for (const course of imports) {
      let record = records.get(course.id);
      if (!record) {
        const item = document.importNode(template.content, true);
        const row = item.querySelector('li')!;
        const image = row.querySelector<HTMLImageElement>('[data-imported-cover]')!;
        row.dataset.courseId = course.id;
        record = { row, title: course.title };
        records.set(course.id, record);
        setupControls(row, course.id, course.title, image, importedCourseUrl(course.id));
        setupDetailsRefresh(row, course.id, course.title);
      }
      renderImportedCard(record.row, course);
    }
    renderOrder();
  }

  setupControls(builtIn, builtInId, builtInTitle, builtInImage, builtInId);
  setupPlaylistDrag(list, move);
  refresh();
  try {
    const notice = sessionStorage.getItem(importDetailsNotice);
    if (notice) {
      status.textContent = notice;
      sessionStorage.removeItem(importDetailsNotice);
    }
  } catch {
    // Library access does not depend on session storage.
  }
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refresh();
  });

  function activeCourses() {
    const { order, removed, builtInDeleted } = readLibrary();
    const courses = new Map(readImportedCourses().map((course) => [course.id, course]));
    if (!builtInDeleted) {
      const builtIn = readImportedCourse(builtInCourseId) ?? {
        id: builtInCourseId,
        kind: 'videos',
        title: builtInTitle,
        videos: systemDesign.lessons.map(({ videoId, title, duration, chapters }) => ({ videoId, title, duration, chapters: [...chapters] })),
      };
      courses.set(builtInId, builtIn);
    }
    return [...new Set([...order, builtInId, ...courses.keys()])].flatMap((id) => {
      const course = courses.get(id);
      return course && !removed.includes(id) && !deleting.has(id) ? [course] : [];
    });
  }

  return { activeCourses, refresh };
}
