import { isChapter, parseChapterLine, type Chapter } from '../data/chapters';
import { playlistIdPattern, videoIdPattern } from '../data/youtube';
import { courseProgressKey, readCourseProgress, readPlaylistProgress, saveCourseProgress } from './progress';

export interface ImportedVideo {
  videoId: string;
  entryId?: string;
  title?: string;
  duration?: number;
  chapters: Chapter[];
}

type CourseSource = { kind: 'videos'; videos: ImportedVideo[]; sourcePlaylistId?: string } | { kind: 'playlist'; playlistId: string; videos?: ImportedVideo[] };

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

export function importedCourseStorageKey(id: string) {
  return storagePrefix + id;
}

export function lastImportedVideoKey(id: string) {
  return `courseyt.import-last:${id}`;
}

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

export function parseChapters(input: string) {
  const chapters: Chapter[] = [];
  const seenTimes = new Set<number>();

  for (const [index, line] of input.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;

    const chapter = parseChapterLine(line);
    if (!chapter) {
      return { error: `Line ${index + 1} needs a timestamp and a chapter title. Use M:SS or H:MM:SS.` };
    }
    if (seenTimes.has(chapter.seconds)) return { error: `Line ${index + 1} repeats a timestamp. Use each timestamp once.` };

    seenTimes.add(chapter.seconds);
    chapters.push(chapter);
  }

  return { chapters: chapters.sort((a, b) => a.seconds - b.seconds) };
}

export function importedCourseUrl(id: string, videoId?: string) {
  return `${importedCoursePath}?${new URLSearchParams(videoId ? { id, video: videoId } : { id })}`;
}

export function videoEntryKey(video: ImportedVideo) {
  return video.entryId ?? video.videoId;
}

function repeatedVideoKey(videoId: string, count: number) {
  return count > 1 ? `${count}:${videoId}` : videoId;
}

export function playlistEntryKey(videoIds: string[], index: number) {
  const videoId = videoIds[index];
  if (!videoId) return;
  let count = 1;
  for (let i = 0; i < index; i++) {
    if (videoIds[i] === videoId) count++;
  }
  return repeatedVideoKey(videoId, count);
}

export function playlistStoragePath(id: string) {
  return id === builtInCourseId ? builtInCoursePath : importedCourseUrl(id);
}

export function playlistWatchUrl(playlistId: string) {
  return `https://www.youtube.com/playlist?list=${playlistId}`;
}

export function rememberImportedVideo(id: string, videoId: string) {
  try {
    const key = lastImportedVideoKey(id);
    if (localStorage.getItem(key) !== videoId) localStorage.setItem(key, videoId);
  } catch {
    // Video navigation remains usable without storage.
  }
}

export function readLastImportedVideo(id: string) {
  try {
    return localStorage.getItem(lastImportedVideoKey(id));
  } catch {
    return null;
  }
}

export function importedCourseEntry(course: ImportedCourse) {
  const path = importedCourseUrl(course.id);
  const storagePath = playlistStoragePath(course.id);
  const position = course.kind === 'playlist' ? readPlaylistProgress(courseProgressKey(storagePath, course.playlistId)) : undefined;
  const total = course.videos?.length;
  if (!course.videos?.length) {
    const action = position && (position === 'completed' || position.index || position.seconds) ? 'Continue course' : 'Open course';
    return { path, action, total, completed: 0, video: undefined };
  }

  const playlistPosition = typeof position === 'object' ? position : undefined;
  const progress = course.videos.map((video, index) => {
    const key = videoEntryKey(video);
    const legacySeconds = playlistPosition &&
      (playlistPosition.entryKey ? playlistPosition.entryKey === key : playlistPosition.index === index)
      ? playlistPosition.seconds : undefined;
    return { key, saved: readCourseProgress(courseProgressKey(storagePath, key)) ?? legacySeconds };
  });
  const unfinished = progress.filter((video) => video.saved !== 'completed');
  const completed = progress.length - unfinished.length;
  if (!unfinished.length) {
    return { path, action: 'Replay course', total, completed, video: progress[0].key };
  }

  const last = readLastImportedVideo(course.id) ?? playlistPosition?.entryKey ??
    (playlistPosition?.index ? progress[playlistPosition.index]?.key : undefined);
  const next = unfinished.find((video) => video.key === last) ?? unfinished.find((video) => video.saved) ?? unfinished[0];
  const started = last || position === 'completed' || progress.some((video) => video.saved);
  return {
    path: next.key === videoEntryKey(course.videos[0]) ? path : importedCourseUrl(course.id, next.key),
    action: started ? 'Continue course' : 'Open course',
    total,
    completed,
    video: next.key,
  };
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

export function isCourseBackupDefinition(value: unknown): value is ImportedCourse {
  if (!value || typeof value !== 'object') return false;
  const course = value as Partial<ImportedCourse>;
  if (typeof course.id !== 'string' || !courseIdPattern.test(course.id) ||
    typeof course.title !== 'string' || !course.title.trim()) return false;
  const videos = course.videos;
  if (videos !== undefined && (!Array.isArray(videos) || !videos.every(isImportedVideo) ||
    new Set(videos.map(videoEntryKey)).size !== videos.length)) return false;
  if (course.kind === 'playlist') return course.id !== builtInCourseId &&
    typeof course.playlistId === 'string' && playlistIdPattern.test(course.playlistId);
  return course.kind === 'videos' && videos !== undefined && (course.sourcePlaylistId === undefined ||
    (typeof course.sourcePlaylistId === 'string' && playlistIdPattern.test(course.sourcePlaylistId)));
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
      const sourcePlaylistId = typeof course.sourcePlaylistId === 'string' && playlistIdPattern.test(course.sourcePlaylistId)
        ? course.sourcePlaylistId : undefined;
      return { id, title, kind: 'videos', videos: course.videos, sourcePlaylistId };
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
    return readCourse(localStorage.getItem(importedCourseStorageKey(id)), id);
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
  localStorage.removeItem(lastImportedVideoKey(id));
  localStorage.removeItem(importedCourseStorageKey(id));
}

export function saveImportedCourse(title: string, source: CourseSource) {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const course: ImportedCourse = { id, title, ...source };
  localStorage.setItem(importedCourseStorageKey(id), JSON.stringify(course));
  return course;
}

export function cachePlaylistVideos(id: string, playlistId: string, videoIds: string[]) {
  const key = importedCourseStorageKey(id);
  const course = readCourse(localStorage.getItem(key), id);
  if (course?.kind !== 'playlist' || course.playlistId !== playlistId) return course;
  if (!videoIds.every((videoId) => videoIdPattern.test(videoId))) return course;

  const occurrences = new Map<string, number>();
  const videos = videoIds.map((videoId): ImportedVideo => {
    const count = (occurrences.get(videoId) ?? 0) + 1;
    occurrences.set(videoId, count);
    return count === 1 ? { videoId, chapters: [] } : { videoId, entryId: repeatedVideoKey(videoId, count), chapters: [] };
  });
  const updated = { ...course, videos };
  if (JSON.stringify(course.videos) !== JSON.stringify(videos)) localStorage.setItem(key, JSON.stringify(updated));
  return updated;
}

export function saveEditedPlaylist(original: ImportedCourse, videos: ImportedVideo[]) {
  const key = importedCourseStorageKey(original.id);
  const course = readCourse(localStorage.getItem(key), original.id);
  if (JSON.stringify(course) !== JSON.stringify(original) && (course || original.id !== builtInCourseId)) return false;

  const sourcePlaylistId = original.kind === 'playlist' ? original.playlistId : original.sourcePlaylistId;
  const updated: ImportedCourse = { id: original.id, title: original.title, kind: 'videos', videos, sourcePlaylistId };
  localStorage.setItem(key, JSON.stringify(updated));

  if (original.kind === 'playlist' && original.videos) {
    const path = playlistStoragePath(original.id);
    const progress = readPlaylistProgress(courseProgressKey(path, original.playlistId));
    if (typeof progress === 'object') {
      const previous = original.videos[progress.index];
      const entry = progress.entryKey ?? (previous && videoEntryKey(previous));
      if (entry) {
        rememberImportedVideo(original.id, entry);
        const progressKey = courseProgressKey(path, entry);
        if (videos.some((video) => videoEntryKey(video) === entry) &&
          readCourseProgress(progressKey) === undefined) {
          saveCourseProgress(progressKey, progress.seconds);
        }
      }
    }
  }
  return true;
}
