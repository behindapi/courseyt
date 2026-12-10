import {
  builtInCourseId, builtInCoursePath, importedCourseStorageKey, isCourseBackupDefinition,
  lastImportedVideoKey, playlistStoragePath, readImportedCourse, readImportedCourses, type ImportedCourse,
} from './imported-courses';
import { libraryStorageKey, readLibrary } from './library-preferences';
import { courseProgressKey, courseProgressStoragePrefix, readCourseProgress, readPlaylistProgress } from './progress';

const entryPattern = /^(?:\d+:)?[A-Za-z0-9_-]{11}$/;
type VideoProgress = NonNullable<ReturnType<typeof readCourseProgress>>;
type PlaylistProgress = NonNullable<ReturnType<typeof readPlaylistProgress>>;

interface SavedProgress {
  videos: Record<string, VideoProgress>;
  lastVideo?: string;
  playlist?: PlaylistProgress;
}

interface LibraryBackup {
  version: 1;
  courses: ImportedCourse[];
  library: ReturnType<typeof readLibrary>;
  progress: Record<string, SavedProgress>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isEntry(value: unknown): value is string {
  return typeof value === 'string' && entryPattern.test(value);
}

function isPosition(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPlaylistPosition(value: unknown): value is PlaylistProgress {
  return value === 'completed' || (isRecord(value) && isPosition(value.index) && isPosition(value.seconds) &&
    (value.entryKey === undefined || isEntry(value.entryKey)));
}

function parseBackup(value: unknown): LibraryBackup | undefined {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.courses) ||
    !value.courses.every(isCourseBackupDefinition) || !isRecord(value.library) || !isRecord(value.progress)) return;

  const courses = new Map(value.courses.map((course) => [course.id, course]));
  if (courses.size !== value.courses.length) return;
  const known = new Set([builtInCoursePath, ...[...courses.keys()].filter((id) => id !== builtInCourseId)]);
  const { order, removed, builtInDeleted } = value.library;
  const isKnownList = (list: unknown): list is string[] => Array.isArray(list) &&
    new Set(list).size === list.length && list.every((id) => typeof id === 'string' && known.has(id));
  if (!isKnownList(order) || !isKnownList(removed) || typeof builtInDeleted !== 'boolean') return;

  const progress: LibraryBackup['progress'] = {};
  for (const [id, saved] of Object.entries(value.progress)) {
    if ((!courses.has(id) && id !== builtInCourseId) || !isRecord(saved) || !isRecord(saved.videos) ||
      (saved.lastVideo !== undefined && !isEntry(saved.lastVideo))) return;
    const course = courses.get(id);
    if (saved.playlist !== undefined && (course?.kind !== 'playlist' || !isPlaylistPosition(saved.playlist) ||
      Object.hasOwn(saved.videos, course.playlistId))) return;
    const videos: SavedProgress['videos'] = {};
    for (const [entry, position] of Object.entries(saved.videos)) {
      if (!isEntry(entry) || (position !== 'completed' && !isPosition(position))) return;
      videos[entry] = position;
    }
    progress[id] = { videos, lastVideo: saved.lastVideo, playlist: saved.playlist };
  }
  return { version: 1, courses: value.courses, library: { order, removed, builtInDeleted }, progress };
}

function exportBackup(): LibraryBackup {
  const preferences = readLibrary();
  const imports = readImportedCourses();
  const editedBuiltIn = readImportedCourse(builtInCourseId);
  const courses = editedBuiltIn ? [...imports, editedBuiltIn] : imports;
  const known = new Set([builtInCoursePath, ...imports.map(({ id }) => id)]);
  const order = [...new Set([...preferences.order, ...known])].filter((id) => known.has(id));
  const removed = [...new Set(preferences.removed)].filter((id) => known.has(id));
  const byPath = new Map([builtInCourseId, ...imports.map(({ id }) => id)].map((id) => [playlistStoragePath(id), id]));
  const progress: LibraryBackup['progress'] = {};
  const progressFor = (id: string) => progress[id] ??= { videos: {} };
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(courseProgressStoragePrefix)) continue;
    const split = key.indexOf(':', courseProgressStoragePrefix.length);
    if (split < 0) continue;
    const id = byPath.get(key.slice(courseProgressStoragePrefix.length, split));
    const entry = key.slice(split + 1);
    if (!id || !isEntry(entry)) continue;
    const position = readCourseProgress(key);
    if (position !== undefined) progressFor(id).videos[entry] = position;
  }

  for (const id of byPath.values()) {
    const lastVideo = localStorage.getItem(lastImportedVideoKey(id));
    if (isEntry(lastVideo)) progressFor(id).lastVideo = lastVideo;
  }
  for (const course of courses) {
    if (course.kind !== 'playlist') continue;
    const position = readPlaylistProgress(courseProgressKey(playlistStoragePath(course.id), course.playlistId));
    if (position !== undefined && isPlaylistPosition(position)) {
      // An 11-character playlist ID can also look like a video ID in storage.
      const saved = progressFor(course.id);
      delete saved.videos[course.playlistId];
      saved.playlist = position;
    }
  }

  return { version: 1, courses, library: { order, removed, builtInDeleted: preferences.builtInDeleted }, progress };
}

function restoreBackup(backup: LibraryBackup) {
  const writes = new Map<string, string>();
  const restored = new Set<string>();
  const skipped = new Set<string>();
  const courses = new Map(backup.courses.map((course) => [course.id, course]));
  const existingLibrary = localStorage.getItem(libraryStorageKey);
  const existingCourses = readImportedCourses();
  const savedBuiltIn = localStorage.getItem(importedCourseStorageKey(builtInCourseId));
  let restoredProgress = 0;
  let skippedProgress = 0;

  for (const course of backup.courses) {
    const key = importedCourseStorageKey(course.id);
    if (localStorage.getItem(key) !== null) skipped.add(course.id);
    else {
      restored.add(course.id);
      writes.set(key, JSON.stringify(course));
    }
  }

  for (const [id, saved] of Object.entries(backup.progress)) {
    const path = playlistStoragePath(id);
    const entries = Object.entries(saved.videos).map(([entry, value]) => [courseProgressKey(path, entry), String(value)]);
    if (saved.lastVideo) entries.push([lastImportedVideoKey(id), saved.lastVideo]);
    const course = courses.get(id);
    if (course?.kind === 'playlist' && saved.playlist !== undefined) {
      const value = saved.playlist === 'completed' ? saved.playlist : JSON.stringify(saved.playlist);
      entries.push([courseProgressKey(path, course.playlistId), value]);
    }
    for (const [key, value] of entries) {
      if (skipped.has(id) || (id === builtInCourseId && savedBuiltIn !== null) || localStorage.getItem(key) !== null) {
        skippedProgress++;
      } else {
        writes.set(key, value);
        restoredProgress++;
      }
    }
  }

  if (existingLibrary === null && !existingCourses.length && savedBuiltIn === null && !skipped.size) {
    writes.set(libraryStorageKey, JSON.stringify(backup.library));
  } else if ([...restored].some((id) => id !== builtInCourseId)) {
    const current = readLibrary();
    const currentOrder = [...new Set([...current.order, builtInCoursePath, ...existingCourses.map(({ id }) => id)])];
    const added = [...new Set([...backup.library.order, ...restored])].filter((id) => restored.has(id) && id !== builtInCourseId);
    const addedIds = new Set(added);
    const removed = [...new Set([...current.removed, ...backup.library.removed.filter((id) => addedIds.has(id))])];
    writes.set(libraryStorageKey, JSON.stringify({ ...current, order: [...currentOrder, ...added], removed }));
  }

  // The library state is written last. Earlier writes only add new keys, so they can be removed on failure.
  const addedKeys: string[] = [];
  try {
    for (const [key, value] of writes) {
      localStorage.setItem(key, value);
      if (key !== libraryStorageKey) addedKeys.push(key);
    }
  } catch (error) {
    for (const key of addedKeys) localStorage.removeItem(key);
    throw error;
  }
  return { restoredCourses: restored.size, skippedCourses: skipped.size, restoredProgress, skippedProgress };
}

export function setupLibraryBackup(refresh: () => void) {
  const actions = document.querySelector<HTMLElement>('#library-backup-actions')!;
  const download = actions.querySelector<HTMLButtonElement>('[data-export-backup]')!;
  const restore = actions.querySelector<HTMLButtonElement>('[data-restore-backup]')!;
  const input = actions.querySelector<HTMLInputElement>('input[type="file"]')!;
  const status = document.querySelector<HTMLElement>('#library-status')!;
  actions.hidden = false;

  download.addEventListener('click', () => {
    try {
      const file = new Blob([JSON.stringify(exportBackup(), null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'courseyt-backup.json';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = 'Library backup downloaded.';
    } catch {
      status.textContent = 'The backup couldn’t be exported. Check that browser storage is available.';
    }
  });

  restore.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file || restore.disabled) return;
    restore.disabled = true;
    download.disabled = true;
    try {
      let backup: LibraryBackup | undefined;
      try {
        backup = parseBackup(JSON.parse(await file.text()));
      } catch {
        // Invalid JSON is reported the same way as an invalid backup schema.
      }
      if (!backup) {
        status.textContent = 'This file isn’t a valid CourseYT library backup.';
        return;
      }
      const validatedBackup = backup;
      const result = navigator.locks
        ? await navigator.locks.request(libraryStorageKey, () => restoreBackup(validatedBackup))
        : restoreBackup(validatedBackup);
      refresh();
      const { restoredCourses, skippedCourses, restoredProgress, skippedProgress } = result;
      status.textContent = `Restored ${restoredCourses} ${restoredCourses === 1 ? 'course' : 'courses'} and ` +
        `${restoredProgress} progress ${restoredProgress === 1 ? 'entry' : 'entries'}. ` +
        `Skipped ${skippedCourses} existing ${skippedCourses === 1 ? 'course' : 'courses'} and ` +
        `${skippedProgress} progress ${skippedProgress === 1 ? 'entry' : 'entries'}.`;
    } catch {
      status.textContent = 'The backup couldn’t be restored. Check that browser storage is available and has space.';
    } finally {
      restore.disabled = false;
      download.disabled = false;
    }
  });
}
