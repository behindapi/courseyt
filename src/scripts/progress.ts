type CourseProgress = number | 'completed';

export function courseProgressKey(path: string, videoId: string) {
  return `courseyt.progress:${path}:${videoId}`;
}

export function readCourseProgress(key: string): CourseProgress | undefined {
  try {
    const value = localStorage.getItem(key);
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
    localStorage.setItem(key, String(progress));
  } catch {
    // Playback remains available when storage is restricted.
  }
}
