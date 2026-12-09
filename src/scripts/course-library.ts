import { setupCoverEditor } from './course-covers';
import { builtInCourseId, importedCourseEntry, importedCourseUrl, readImportedCourse, readImportedCourses } from './imported-courses';
import { setupPlaylistDrag } from './playlist-drag';
import { readCourseProgress } from './progress';
import { readUsername } from './username';

const storageKey = 'courseyt.library';

function readLibrary() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    const keys = (list: unknown) => Array.isArray(list) ? list.filter((key): key is string => typeof key === 'string') : [];
    return { order: keys(value?.order), removed: keys(value?.removed) };
  } catch {
    return { order: [], removed: [] } as { order: string[]; removed: string[] };
  }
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
  const credit = document.querySelector<HTMLElement>('#library-playlist-credit')!;
  const profile = document.querySelector<HTMLElement>('#catalog-profile')!;
  const greeting = document.querySelector<HTMLElement>('#greeting')!;
  const records = new Map([[builtInId, { title: builtInTitle, row: builtIn }]]);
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
    const editor = controls.querySelector<HTMLElement>('[data-cover-editor]')!;
    const label = id === builtInId ? `Hide ${title}` : `Remove ${title}`;
    for (const [button, name] of [[handle, `Reorder ${title}`], [remove, label],
      [editor.querySelector<HTMLButtonElement>('[data-cover-change]')!, `Edit cover for ${title}`]] as const) {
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
    void setupCoverEditor(editor, image, coverKey);
  }

  function renderOrder() {
    preferences.order = [...new Set([...preferences.order.filter((id) => records.has(id)), ...records.keys()])];
    visible = preferences.order.filter((id) => !preferences.removed.includes(id));
    list.replaceChildren(...visible.map((id) => records.get(id)!.row));
    empty.hidden = visible.length > 0;
    orderHelp.hidden = visible.length < 2;
    credit.hidden = !visible.includes(builtInId);

    const removed = preferences.order.filter((id) => preferences.removed.includes(id));
    removedSection.hidden = removed.length === 0;
    removedList.replaceChildren(...removed.map((id) => {
      const { title, row } = records.get(id)!;
      const item = document.importNode(removedTemplate.content, true);
      const restore = item.querySelector<HTMLButtonElement>('[data-restore-course]')!;
      item.querySelector('[data-removed-title]')!.textContent = title;
      restore.dataset.restoreCourse = id;
      restore.setAttribute('aria-label', `Restore ${title}`);
      restore.addEventListener('click', () => {
        if (!commit({ ...preferences, removed: preferences.removed.filter((key) => key !== id) })) return;
        renderOrder();
        row.querySelector('a')?.focus();
        status.textContent = `${title} restored to the library.`;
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
    builtInLink.querySelector<HTMLElement>('[data-course-status]')!.hidden = completed === 0;
    builtInLink.querySelector('[data-completed]')!.textContent = allComplete ? 'Completed' : `${completed} of ${lessons.length} completed`;
    builtInLink.querySelector('[data-course-action]')!.textContent = allComplete ? 'Replay course' : completed || current ? 'Continue course' : 'Open course';
    const editedBuiltIn = readImportedCourse(builtInCourseId);
    if (editedBuiltIn) {
      const entry = importedCourseEntry(editedBuiltIn);
      builtInLink.href = entry.path;
      builtInLink.querySelector('[data-course-action]')!.textContent = entry.action;
      builtInLink.querySelector<HTMLElement>('[data-course-status]')!.hidden = true;
    }

    const imports = readImportedCourses();
    const currentIds = new Set([builtInId, ...imports.map((course) => course.id)]);
    for (const [id, { row }] of records) {
      if (currentIds.has(id)) continue;
      const image = row.querySelector<HTMLImageElement>('[data-imported-cover]');
      if (image?.src.startsWith('blob:')) URL.revokeObjectURL(image.src);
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
      }
      const entry = importedCourseEntry(course);
      record.row.querySelector<HTMLAnchorElement>('[data-imported-course]')!.href = entry.path;
      record.row.querySelector('[data-imported-title]')!.textContent = course.title;
      record.row.querySelector('[data-imported-action]')!.textContent = entry.action;
    }
    renderOrder();
  }

  setupControls(builtIn, builtInId, builtInTitle, builtInImage, builtInId);
  setupPlaylistDrag(list, move);
  refresh();
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refresh();
  });
}
