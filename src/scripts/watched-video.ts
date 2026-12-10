import { profileStorage } from './profile-storage';
type WatchRange = [start: number, end: number];
type WatchedVideo = { duration: number; ranges: WatchRange[] };

function readWatchedVideo(key: string): WatchedVideo {
  try {
    const saved = JSON.parse(profileStorage.getItem(key) ?? 'null') as WatchedVideo | null;
    if (saved && Number.isFinite(saved.duration) && saved.duration > 0 && Array.isArray(saved.ranges)) {
      const ranges = saved.ranges.filter((range) => Array.isArray(range) && range.length === 2 &&
        Number.isFinite(range[0]) && Number.isFinite(range[1]) && range[0] >= 0 && range[1] > range[0]);
      return { duration: saved.duration, ranges: mergeRanges(ranges) };
    }
  } catch {
    // Continue tracking in memory when browser storage is unavailable.
  }
  return { duration: 0, ranges: [] };
}

function mergeRanges(ranges: WatchRange[]) {
  const merged: WatchRange[] = [];
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export function trackWatchedVideo(progressKey: string) {
  const key = `${progressKey}:watched`;
  let { duration, ranges } = readWatchedVideo(key);
  let previous: { position: number; time: number; rate: number } | undefined;
  let dirty = false;

  return {
    sample(position: number, videoDuration: number, rate: number, time: number) {
      if (!Number.isFinite(position) || position < 0 || !Number.isFinite(videoDuration) || videoDuration <= 0 ||
        !Number.isFinite(rate) || rate <= 0) {
        previous = undefined;
        return;
      }
      if (duration !== videoDuration) {
        duration = videoDuration;
        dirty = true;
      }
      position = Math.min(position, duration);
      const last = previous;
      previous = { position, rate, time };
      if (!last || position <= last.position) return;

      // A seek can move the playhead farther than playback could have advanced.
      const elapsed = (time - last.time) / 1000;
      const expected = elapsed * Math.max(rate, last.rate);
      if (elapsed <= 0 || elapsed > 2 || position - last.position > expected + 0.2) return;
      ranges = mergeRanges([...ranges, [last.position, position]]);
      dirty = true;
    },
    breakPlayback() {
      previous = undefined;
    },
    canComplete() {
      const watched = ranges.reduce((total, [start, end]) =>
        total + Math.max(0, Math.min(end, duration) - start), 0);
      return duration > 0 && watched >= duration / 2;
    },
    save() {
      if (!dirty) return;
      try {
        ranges = mergeRanges([...ranges, ...readWatchedVideo(key).ranges]);
        profileStorage.setItem(key, JSON.stringify({ duration, ranges }));
        dirty = false;
      } catch {
        // Keep the current session's watched ranges when storage is full or blocked.
      }
    },
  };
}
