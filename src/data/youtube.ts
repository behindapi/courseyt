export const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
export const playlistIdPattern = /^[A-Za-z0-9_-]{2,}$/;

export type MetadataQuery = { playlistId: string } | { videoIds: string[]; sourcePlaylistId?: string };

export interface YouTubeSourceDetails {
  title?: string;
  description?: string;
}

export interface YouTubeVideoDetails extends YouTubeSourceDetails {
  videoId: string;
  duration?: number;
  availability: 'available' | 'unavailable' | 'youtube-only';
}

export function isYouTubeSourceDetails(value: unknown): value is YouTubeSourceDetails {
  if (!value || typeof value !== 'object') return false;
  const { title, description } = value as YouTubeSourceDetails;
  return (title === undefined || typeof title === 'string') &&
    (description === undefined || typeof description === 'string');
}

export function isYouTubeVideoDetails(value: unknown): value is YouTubeVideoDetails {
  if (!isYouTubeSourceDetails(value)) return false;
  const { videoId, duration, availability } = value as Partial<YouTubeVideoDetails>;
  return typeof videoId === 'string' && videoIdPattern.test(videoId) &&
    (duration === undefined || (Number.isSafeInteger(duration) && duration > 0)) &&
    (availability === 'available' || availability === 'unavailable' || availability === 'youtube-only');
}
