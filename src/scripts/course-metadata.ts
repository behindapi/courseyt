import { profileStorage } from './profile-storage';
import { isYouTubeSourceDetails, isYouTubeVideoDetails, type MetadataQuery, type YouTubeSourceDetails, type YouTubeVideoDetails } from '../data/youtube';
import { saveVideoCover } from './course-covers';
import { cachePlaylistVideos, readImportedCourse, type ImportedCourse } from './imported-courses';

const metadataPrefix = 'courseyt.metadata:';
const maxCacheAge = 30 * 24 * 60 * 60 * 1000;
export const importDetailsNotice = 'courseyt.import-details-notice';

export class YouTubeDetailsError extends Error {
  constructor(message: string, public readonly needsSetup: boolean) {
    super(message);
  }
}

export function readCachedCourseMetadata(courseId: string) {
  const details = { videos: new Map<string, YouTubeVideoDetails>(), playlist: undefined as YouTubeSourceDetails | undefined };
  try {
    const key = metadataPrefix + courseId;
    const raw = profileStorage.getItem(key);
    if (!raw) return details;
    const value = JSON.parse(raw);
    if (!Number.isFinite(value?.fetchedAt) || Date.now() - value.fetchedAt >= maxCacheAge) {
      profileStorage.removeItem(key);
      return details;
    }
    if (Array.isArray(value.videos)) {
      for (const video of value.videos) {
        if (isYouTubeVideoDetails(video)) details.videos.set(video.videoId, video);
      }
    }
    if (isYouTubeSourceDetails(value.playlist)) details.playlist = value.playlist;
  } catch {
    // Playback and local edits still work when metadata storage is unavailable.
  }
  return details;
}

export function readCachedVideoDetails(courseId: string) {
  return readCachedCourseMetadata(courseId).videos;
}

export function deleteCourseMetadata(courseId: string) {
  profileStorage.removeItem(metadataPrefix + courseId);
}

export async function refreshCourseDetails(course: ImportedCourse, { signal, includeCover }: { signal?: AbortSignal; includeCover?: boolean } = {}) {
  const videoIds = course.videos?.map((video) => video.videoId);
  if (videoIds?.length === 0) return { course, videos: [] };

  const query: MetadataQuery = course.kind === 'playlist' && !course.videos
    ? { playlistId: course.playlistId }
    : { videoIds: videoIds ?? [], sourcePlaylistId: course.kind === 'playlist' ? course.playlistId : undefined };
  const timeout = AbortSignal.timeout(18000);
  const response = await fetch('/api/youtube/metadata/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...query, includeCover }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const result = await response.json().catch(() => undefined);
  if (!response.ok || !Array.isArray(result?.videos) || !result.videos.every(isYouTubeVideoDetails)) {
    throw new YouTubeDetailsError(
      typeof result?.error === 'string' ? result.error : 'YouTube details couldn’t be loaded. Try refreshing later.',
      result?.code === 'youtube_not_configured',
    );
  }
  const videos: YouTubeVideoDetails[] = result.videos;
  let saved = readImportedCourse(course.id);
  if (!saved) return { course, videos };
  if ('playlistId' in query && saved.kind === 'playlist' && !saved.videos) {
    saved = cachePlaylistVideos(saved.id, saved.playlistId, videos.map((video) => video.videoId)) ?? saved;
  }
  const playlist = isYouTubeSourceDetails(result.playlist) ? result.playlist : undefined;
  profileStorage.setItem(metadataPrefix + course.id, JSON.stringify({ fetchedAt: Date.now(), videos, playlist }));
  if (includeCover !== false && result.cover?.videoId === saved.videos?.[0]?.videoId && typeof result.cover?.jpeg === 'string') {
    await saveVideoCover(result.cover.videoId, result.cover.jpeg);
  }
  return { course: saved, videos };
}
