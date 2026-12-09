import { playlistIdPattern, videoIdPattern } from '../data/youtube';
import { courseProgressKey, readCourseProgress, readPlaylistProgress, saveCourseProgress } from './progress';

interface Chapter {
  title: string;
  seconds: number;
}

export interface ImportedVideo {
  videoId: string;
  entryId?: string;
  title?: string;
  duration?: number;
  chapters: Chapter[];
}

type CourseSource = { kind: 'videos'; videos: ImportedVideo[] } | { kind: 'playlist'; playlistId: string; videos?: ImportedVideo[] };

export type ImportedCourse = CourseSource & {
  id: string;
  title: string;
};

const storagePrefix = 'courseyt.import:';
const importedCoursePath = '/courses/imported/';
const courseIdPattern = /^[a-f0-9]{24}$/;
const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
export const builtInCourseId = '000000000000000000000000';
export const builtInCoursePath = '/courses/system-design/';

function parseWebUrl(input: string) {
  const link = input.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(link) ? link : `https://${link}`);
  } catch {
    return;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return;
  return url;
}

export function parseYouTubeVideoId(input: string): string | undefined {
  const url = parseWebUrl(input);
  if (!url) return;
  const path = url.pathname.replace(/\/$/, '');
  let videoId: string | null | undefined;

  if (url.hostname === 'youtu.be') {
    videoId = path.slice(1);
  } else if (youtubeHosts.has(url.hostname)) {
    videoId = path === '/watch' ? url.searchParams.get('v') : path.match(/^\/(?:shorts|live|embed)\/([^/]+)$/)?.[1];
  } else if (url.hostname === 'www.youtube-nocookie.com' || url.hostname === 'youtube-nocookie.com') {
    videoId = path.match(/^\/embed\/([^/]+)$/)?.[1];
  }

  if (videoId && videoIdPattern.test(videoId)) return videoId;
}

export function parseYouTubePlaylistId(input: string) {
  const url = parseWebUrl(input);
  if (!url || !youtubeHosts.has(url.hostname)) return;
  const path = url.pathname.replace(/\/$/, '');
  const id = url.searchParams.get('list');
  if ((path === '/playlist' || path === '/embed/videoseries') && id && playlistIdPattern.test(id)) return id;
}

export function parseCourseLinks(input: string): { source: CourseSource } | { error: string } {
  const playlistId = parseYouTubePlaylistId(input);
  if (playlistId && !input.trim().includes('\n')) return { source: { kind: 'playlist', playlistId } };

  const videos: ImportedVideo[] = [];
  const seen = new Set<string>();
  for (const [index, line] of input.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const videoId = parseYouTubeVideoId(line);
    if (!videoId) return { error: `Line ${index + 1} must link to one YouTube video. To import a playlist, paste its link on its own.` };
    if (seen.has(videoId)) return { error: `Line ${index + 1} repeats a video. Include each video once.` };
    seen.add(videoId);
    videos.push({ videoId, chapters: [] });
  }
  if (!videos.length) return { error: 'Enter a YouTube playlist link or one video link per line.' };
  return { source: { kind: 'videos', videos } };
}

function parseTimestamp(timestamp: string) {
  const parts = timestamp.split(':').map(Number);
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  return parts.slice(1).every((part) => part < 60) && Number.isSafeInteger(seconds) ? seconds : undefined;
}

export function parseChapters(input: string) {
  const chapters: Chapter[] = [];
  const seenTimes = new Set<number>();

  for (const [index, line] of input.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;

    const match = line.trim().match(/^(\d+(?::\d{2}){1,2})\s+(.+)$/);
    const seconds = match && parseTimestamp(match[1]);
    const title = match?.[2].replace(/^[-–—](?:\s+|$)/, '').trim();
    if (seconds == null || !title) {
      return { error: `Line ${index + 1} needs a timestamp and a chapter title. Use M:SS or H:MM:SS.` };
    }
    if (seenTimes.has(seconds)) return { error: `Line ${index + 1} repeats a timestamp. Use each timestamp once.` };

    seenTimes.add(seconds);
    chapters.push({ title, seconds });
  }

  return { chapters: chapters.sort((a, b) => a.seconds - b.seconds) };
}

export function importedCourseUrl(id: string, videoId?: string) {
  return `${importedCoursePath}?${new URLSearchParams(videoId ? { id, video: videoId } : { id })}`;
}

export function videoEntryKey(video: ImportedVideo) {
  return video.entryId ?? video.videoId;
}

export function playlistStoragePath(id: string) {
  return id === builtInCourseId ? builtInCoursePath : importedCourseUrl(id);
}

export function playlistWatchUrl(playlistId: string) {
  return `https://www.youtube.com/playlist?list=${playlistId}`;
}

export function rememberImportedVideo(id: string, videoId: string) {
  try {
    const key = `courseyt.import-last:${id}`;
    if (localStorage.getItem(key) !== videoId) localStorage.setItem(key, videoId);
  } catch {
    // Video navigation remains usable without storage.
  }
}

export function readLastImportedVideo(id: string) {
  try {
    return localStorage.getItem(`courseyt.import-last:${id}`);
  } catch {
    return null;
  }
}

export function importedCourseEntry(course: ImportedCourse) {
  const path = importedCourseUrl(course.id);
  const storagePath = playlistStoragePath(course.id);
  if (course.kind === 'playlist') {
    const progress = readPlaylistProgress(courseProgressKey(storagePath, course.playlistId));
    const action = progress === 'completed' ? 'Replay course' : progress && (progress.index || progress.seconds) ? 'Continue course' : 'Open course';
    return { path, action };
  }

  if (!course.videos.length) return { path, action: 'Open course' };
  const progress = course.videos.map((video) => {
    const key = videoEntryKey(video);
    return { key, saved: readCourseProgress(courseProgressKey(storagePath, key)) };
  });
  if (progress.every((video) => video.saved === 'completed')) return { path, action: 'Replay course' };

  const last = readLastImportedVideo(course.id);
  const unfinished = progress.filter((video) => video.saved !== 'completed');
  const next = unfinished.find((video) => video.key === last) ?? unfinished.find((video) => video.saved) ?? unfinished[0];
  const started = progress.some((video) => video.key === last || video.saved);
  return {
    path: next.key === videoEntryKey(course.videos[0]) ? path : importedCourseUrl(course.id, next.key),
    action: started ? 'Continue course' : 'Open course',
  };
}

function isChapter(value: unknown): value is Chapter {
  if (!value || typeof value !== 'object') return false;
  const { title, seconds } = value as Partial<Chapter>;
  return typeof title === 'string' && Boolean(title.trim()) && typeof seconds === 'number' &&
    Number.isSafeInteger(seconds) && seconds >= 0;
}

function isImportedVideo(value: unknown): value is ImportedVideo {
  if (!value || typeof value !== 'object') return false;
  const { videoId, entryId, title, duration, chapters } = value as Partial<ImportedVideo>;
  return typeof videoId === 'string' && videoIdPattern.test(videoId) && Array.isArray(chapters) &&
    (entryId === undefined || (typeof entryId === 'string' && /^\d+:[A-Za-z0-9_-]{11}$/.test(entryId))) &&
    (title === undefined || typeof title === 'string') &&
    (duration === undefined || (Number.isSafeInteger(duration) && duration > 0)) &&
    chapters.every((chapter, index) => isChapter(chapter) && (index === 0 || chapter.seconds > chapters[index - 1].seconds));
}

function readCourse(raw: string | null, id: string): ImportedCourse | undefined {
  if (!raw) return;
  try {
    const course = JSON.parse(raw);
    if (course?.id !== id || typeof course.title !== 'string' || !course.title.trim()) return;
    const title: string = course.title;
    if (course.kind === 'playlist' && typeof course.playlistId === 'string' && playlistIdPattern.test(course.playlistId)) {
      const videos = Array.isArray(course.videos) && course.videos.every(isImportedVideo) ? course.videos : undefined;
      return { id, title, kind: 'playlist', playlistId: course.playlistId, videos };
    }
    if (course.kind === 'videos' && Array.isArray(course.videos) && course.videos.every(isImportedVideo)) {
      return { id, title, kind: 'videos', videos: course.videos };
    }
    if (!course.kind && isImportedVideo(course)) {
      return { id, title, kind: 'videos', videos: [{ videoId: course.videoId, chapters: course.chapters }] };
    }
  } catch {
    // Ignore malformed saved courses.
  }
}

export function readImportedCourse(id: string): ImportedCourse | undefined {
  if (!courseIdPattern.test(id)) return;
  try {
    return readCourse(localStorage.getItem(storagePrefix + id), id);
  } catch {
    // Storage can be unavailable in some browsers.
  }
}

export function readImportedCourses() {
  const courses: ImportedCourse[] = [];
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(storagePrefix)) continue;
      const id = key.slice(storagePrefix.length);
      if (id === builtInCourseId) continue;
      const course = readImportedCourse(id);
      if (course) courses.push(course);
    }
  } catch {
    // The built-in course remains available when storage is restricted.
  }
  return courses.sort((a, b) => a.title.localeCompare(b.title));
}

export function deleteImportedCourse(id: string) {
  if (!courseIdPattern.test(id) || id === builtInCourseId) return;
  const progressPrefix = courseProgressKey(playlistStoragePath(id), '');
  for (let index = localStorage.length - 1; index >= 0; index--) {
    const key = localStorage.key(index);
    if (key?.startsWith(progressPrefix)) localStorage.removeItem(key);
  }
  localStorage.removeItem(`courseyt.import-last:${id}`);
  localStorage.removeItem(storagePrefix + id);
}

export function saveImportedCourse(title: string, source: CourseSource) {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const course: ImportedCourse = { id, title, ...source };
  localStorage.setItem(storagePrefix + id, JSON.stringify(course));
  return course;
}

export function cachePlaylistVideos(id: string, playlistId: string, videoIds: string[]) {
  const key = storagePrefix + id;
  const course = readCourse(localStorage.getItem(key), id);
  if (course?.kind !== 'playlist' || course.playlistId !== playlistId) return course;
  if (!videoIds.every((videoId) => videoIdPattern.test(videoId))) return course;

  const occurrences = new Map<string, number>();
  const videos = videoIds.map((videoId): ImportedVideo => {
    const count = (occurrences.get(videoId) ?? 0) + 1;
    occurrences.set(videoId, count);
    return count === 1 ? { videoId, chapters: [] } : { videoId, entryId: `${count}:${videoId}`, chapters: [] };
  });
  const updated = { ...course, videos };
  if (JSON.stringify(course.videos) !== JSON.stringify(videos)) localStorage.setItem(key, JSON.stringify(updated));
  return updated;
}

export function saveEditedPlaylist(original: ImportedCourse, videos: ImportedVideo[]) {
  const key = storagePrefix + original.id;
  const course = readCourse(localStorage.getItem(key), original.id);
  if (JSON.stringify(course) !== JSON.stringify(original) && (course || original.id !== builtInCourseId)) return false;

  const updated: ImportedCourse = { id: original.id, title: original.title, kind: 'videos', videos };
  localStorage.setItem(key, JSON.stringify(updated));

  if (original.kind === 'playlist' && original.videos) {
    const path = importedCourseUrl(original.id);
    const progress = readPlaylistProgress(courseProgressKey(path, original.playlistId));
    if (progress === 'completed') {
      original.videos.forEach((video) => saveCourseProgress(courseProgressKey(path, videoEntryKey(video)), 'completed'));
    } else if (progress && original.videos[progress.index]) {
      const entry = videoEntryKey(original.videos[progress.index]);
      saveCourseProgress(courseProgressKey(path, entry), progress.seconds);
      rememberImportedVideo(original.id, entry);
    }
  }
  return true;
}
