import { isChapter, type Chapter } from './chapters';

export const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
export const playlistIdPattern = /^[A-Za-z0-9_-]{2,}$/;
export const maxYouTubeQueryLength = 200;

export function playlistWatchUrl(playlistId: string) {
  return `https://www.youtube.com/playlist?list=${playlistId}`;
}

export interface YouTubeSearchResult {
  videoId: string;
  title: string;
  channel: string;
  thumbnail?: string;
}

export interface YouTubeSearchPage {
  items: YouTubeSearchResult[];
  nextPageToken?: string;
}

export type MetadataQuery = ({ playlistId: string } | { videoIds: string[]; sourcePlaylistId?: string }) & { includeCover?: boolean };

export interface YouTubeSourceDetails {
  title?: string;
  description?: string;
}

export interface YouTubeVideoDetails extends YouTubeSourceDetails {
  videoId: string;
  duration?: number;
  chapters?: Chapter[];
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
  const { videoId, duration, chapters, availability } = value as Partial<YouTubeVideoDetails>;
  return typeof videoId === 'string' && videoIdPattern.test(videoId) &&
    (duration === undefined || (Number.isSafeInteger(duration) && duration > 0)) &&
    (chapters === undefined || (Array.isArray(chapters) &&
      chapters.every((chapter, index) => isChapter(chapter) && (!index || chapter.seconds > chapters[index - 1].seconds)))) &&
    (availability === 'available' || availability === 'unavailable' || availability === 'youtube-only');
}
