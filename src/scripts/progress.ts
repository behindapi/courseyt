import { profileStorage } from './profile-storage';
type CourseProgress = number | 'completed';
type PlaylistPosition = { index: number; seconds: number; entryKey?: string };
type PlaylistProgress = PlaylistPosition | 'completed';

export const courseProgressStoragePrefix = 'courseyt.progress:';

export function courseProgressKey(path: string, videoId: string) {
  return `${courseProgressStoragePrefix}${path}:${videoId}`;
}

export function readCourseProgress(key: string): CourseProgress | undefined {
  try {
    const value = profileStorage.getItem(key);
    if (value === 'completed') return value;
    if (value && /^\d+$/.test(value)) {
      const seconds = Number(value);
      if (Number.isSafeInteger(seconds)) return seconds;
    }
  } catch {
    // Playback remains available when storage is restricted.
  }
}

export function saveCourseProgress(key: string, progress: CourseProgress) {
  try {
    if (progress !== 'completed' && readCourseProgress(key) === 'completed') return true;
    profileStorage.setItem(key, String(progress));
    return true;
  } catch {
    // Playback remains available when storage is restricted.
    return false;
  }
}

export function readPlaylistProgress(key: string): PlaylistProgress | undefined {
  try {
    const raw = profileStorage.getItem(key);
    if (!raw) return;
    if (raw === 'completed') return raw;
    const value: Partial<PlaylistPosition> | null = JSON.parse(raw);
    if (value && typeof value.index === 'number' && Number.isSafeInteger(value.index) && value.index >= 0 &&
      typeof value.seconds === 'number' && Number.isSafeInteger(value.seconds) && value.seconds >= 0) {
      return { index: value.index, seconds: value.seconds, entryKey: typeof value.entryKey === 'string' ? value.entryKey : undefined };
    }
  } catch {
    // Ignore unavailable or malformed progress.
  }
}

export function savePlaylistProgress(key: string, progress: PlaylistProgress) {
  try {
    profileStorage.setItem(key, progress === 'completed' ? progress : JSON.stringify(progress));
  } catch {
    // Playback remains available when storage is restricted.
  }
}
