import { readStoredCourseCover, restoreCourseCovers, type CourseCover } from './course-covers';
import {
  builtInCourseId, builtInCoursePath, importedCourseStorageKey, isCourseBackupDefinition,
  lastImportedVideoKey, playlistStoragePath, readImportedCourse, readImportedCourses, type ImportedCourse,
} from './imported-courses';
import { decodeBackupCover, encodeBackupCover, type BackupCover } from './library-backup-covers';
import { libraryStorageKey, readLibrary } from './library-preferences';
import { courseProgressKey, courseProgressStoragePrefix, readCourseProgress, readPlaylistProgress } from './progress';
import { maxUsernameLength, usernameKey } from './username';

const entryPattern = /^(?:\d+:)?[A-Za-z0-9_-]{11}$/;
type VideoProgress = NonNullable<ReturnType<typeof readCourseProgress>>;
type PlaylistProgress = NonNullable<ReturnType<typeof readPlaylistProgress>>;

interface SavedProgress {
  videos: Record<string, VideoProgress>;
  lastVideo?: string;
  playlist?: PlaylistProgress;
}

interface LibraryData {
  courses: ImportedCourse[];
  library: ReturnType<typeof readLibrary>;
  progress: Record<string, SavedProgress>;
}

type LibraryBackup = LibraryData & { version: 2; covers: Record<string, BackupCover>; username?: string };
type ParsedBackup = LibraryData & { covers: Map<string, CourseCover>; username?: string };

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

async function parseBackup(value: unknown): Promise<ParsedBackup | undefined> {
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2) || !Array.isArray(value.courses) ||
    !value.courses.every(isCourseBackupDefinition) || !isRecord(value.library) || !isRecord(value.progress)) return;

  const courses = new Map(value.courses.map((course) => [course.id, course]));
  if (courses.size !== value.courses.length) return;
  const known = new Set([builtInCoursePath, ...[...courses.keys()].filter((id) => id !== builtInCourseId)]);
  const { order, removed, builtInDeleted } = value.library;
  const isKnownList = (list: unknown): list is string[] => Array.isArray(list) &&
    new Set(list).size === list.length && list.every((id) => typeof id === 'string' && known.has(id));
  if (!isKnownList(order) || !isKnownList(removed) || typeof builtInDeleted !== 'boolean') return;

  const progress: LibraryData['progress'] = {};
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
  const data = { courses: value.courses, library: { order, removed, builtInDeleted }, progress };
  const covers = new Map<string, CourseCover>();
  if (value.version === 1) return { ...data, covers };
  const username = value.username;
  if ((username !== undefined && (typeof username !== 'string' || !username.trim() || username.length > maxUsernameLength)) ||
    !isRecord(value.covers)) return;
  for (const [id, encoded] of Object.entries(value.covers)) {
    if ((!courses.has(id) && id !== builtInCourseId) || (id === builtInCourseId && builtInDeleted)) return;
    const cover = await decodeBackupCover(encoded);
    if (!cover) return;
    covers.set(id, cover);
  }
  return { ...data, covers, username: username?.trim() };
}

async function exportBackup(): Promise<LibraryBackup> {
  const preferences = readLibrary();
  const imports = readImportedCourses();
  const editedBuiltIn = readImportedCourse(builtInCourseId);
  const courses = editedBuiltIn ? [...imports, editedBuiltIn] : imports;
  const known = new Set([builtInCoursePath, ...imports.map(({ id }) => id)]);
  const order = [...new Set([...preferences.order, ...known])].filter((id) => known.has(id));
  const removed = [...new Set(preferences.removed)].filter((id) => known.has(id));
  const byPath = new Map([builtInCourseId, ...imports.map(({ id }) => id)].map((id) => [playlistStoragePath(id), id]));
  const progress: LibraryData['progress'] = {};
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

  const username = localStorage.getItem(usernameKey)?.trim() || undefined;
  const covers: LibraryBackup['covers'] = {};
  for (const [path, id] of byPath) {
    if (id === builtInCourseId && preferences.builtInDeleted) continue;
    const cover = await readStoredCourseCover(path);
    if (cover) covers[id] = await encodeBackupCover(cover);
  }
  return { version: 2, courses, library: { order, removed, builtInDeleted: preferences.builtInDeleted }, progress, covers, username };
}

async function restoreBackup(backup: ParsedBackup) {
  const writes = new Map<string, string>();
  const restored = new Set<string>();
  const skipped = new Set<string>();
  const courses = new Map(backup.courses.map((course) => [course.id, course]));
  const existingLibrary = localStorage.getItem(libraryStorageKey);
  const existingCourses = readImportedCourses();
  const savedBuiltIn = localStorage.getItem(importedCourseStorageKey(builtInCourseId));
  const currentLibrary = readLibrary();
  const existingUsername = localStorage.getItem(usernameKey);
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

  const restoredUsername = existingUsername?.trim() ? undefined : backup.username;
  if (restoredUsername) writes.set(usernameKey, restoredUsername);

  if (existingLibrary === null && !existingCourses.length && savedBuiltIn === null && !skipped.size) {
    writes.set(libraryStorageKey, JSON.stringify(backup.library));
  } else if ([...restored].some((id) => id !== builtInCourseId)) {
    const currentOrder = [...new Set([...currentLibrary.order, builtInCoursePath, ...existingCourses.map(({ id }) => id)])];
    const added = [...new Set([...backup.library.order, ...restored])].filter((id) => restored.has(id) && id !== builtInCourseId);
    const addedIds = new Set(added);
    const removed = [...new Set([...currentLibrary.removed, ...backup.library.removed.filter((id) => addedIds.has(id))])];
    writes.set(libraryStorageKey, JSON.stringify({ ...currentLibrary, order: [...currentOrder, ...added], removed }));
  }

  const covers = new Map<string, CourseCover>();
  for (const [id, cover] of backup.covers) {
    if (skipped.has(id) || (id === builtInCourseId && (currentLibrary.builtInDeleted || savedBuiltIn !== null))) continue;
    covers.set(playlistStoragePath(id), cover);
  }

  const previous = new Map<string, string | null>();
  for (const key of writes.keys()) {
    const before = key === libraryStorageKey ? existingLibrary : key === usernameKey ? existingUsername : null;
    previous.set(key, before);
  }
  const writtenKeys: string[] = [];
  let restoredCovers: number;
  try {
    restoredCovers = await restoreCourseCovers(covers, () => {
      for (const [key, before] of previous) {
        if (localStorage.getItem(key) !== before) throw new Error('Library changed during restore');
      }
      for (const [key, value] of writes) {
        localStorage.setItem(key, value);
        writtenKeys.push(key);
      }
    });
  } catch (error) {
    for (const key of writtenKeys.reverse()) {
      if (localStorage.getItem(key) !== writes.get(key)) continue;
      const before = previous.get(key);
      if (before == null) localStorage.removeItem(key);
      else localStorage.setItem(key, before);
    }
    throw error;
  }
  return { restoredCourses: restored.size, skippedCourses: skipped.size, restoredProgress, skippedProgress,
    restoredCovers, skippedCovers: backup.covers.size - restoredCovers,
    usernameStatus: backup.username ? (restoredUsername ? 'Username restored.' : 'Existing username kept.') : '' };
}

export function setupLibraryBackup(refresh: () => void) {
  const actions = document.querySelector<HTMLElement>('#library-backup-actions')!;
  const download = actions.querySelector<HTMLButtonElement>('[data-export-backup]')!;
  const restore = actions.querySelector<HTMLButtonElement>('[data-restore-backup]')!;
  const input = actions.querySelector<HTMLInputElement>('input[type="file"]')!;
  const status = document.querySelector<HTMLElement>('#library-status')!;
  actions.hidden = false;

  download.addEventListener('click', async () => {
    if (download.disabled) return;
    download.disabled = restore.disabled = true;
    status.textContent = 'Preparing library backup…';
    try {
      const file = new Blob([JSON.stringify(await exportBackup(), null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'courseyt-backup.json';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = 'Library backup downloaded.';
    } catch {
      status.textContent = 'The backup couldn’t be exported. Check that browser storage is available.';
    } finally {
      download.disabled = restore.disabled = false;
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
      let backup: ParsedBackup | undefined;
      try {
        backup = await parseBackup(JSON.parse(await file.text()));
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
        : await restoreBackup(validatedBackup);
      refresh();
      const { restoredCourses, skippedCourses, restoredProgress, skippedProgress } = result;
      status.textContent = `Restored ${restoredCourses} ${restoredCourses === 1 ? 'course' : 'courses'} and ` +
        `${restoredProgress} progress ${restoredProgress === 1 ? 'entry' : 'entries'}. ` +
        `Skipped ${skippedCourses} existing ${skippedCourses === 1 ? 'course' : 'courses'} and ` +
        `${skippedProgress} progress ${skippedProgress === 1 ? 'entry' : 'entries'}.`;
      if (validatedBackup.covers.size) {
        status.textContent += ` Restored ${result.restoredCovers} ${result.restoredCovers === 1 ? 'cover' : 'covers'} and skipped ${result.skippedCovers}.`;
      }
      if (result.usernameStatus) status.textContent += ` ${result.usernameStatus}`;
    } catch {
      status.textContent = 'The backup couldn’t be restored. Check that browser storage is available and has space.';
    } finally {
      restore.disabled = false;
      download.disabled = false;
    }
  });
}
