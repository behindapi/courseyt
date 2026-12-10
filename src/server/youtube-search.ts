import { videoIdPattern, type YouTubeSearchPage } from '../data/youtube';

const pageSize = 12;
const cacheLifetime = 5 * 60 * 1000;
const cacheLimit = 100;
const rateWindow = 60 * 1000;
const maxUpstreamRequests = 12;
const cache = new Map<string, { page: YouTubeSearchPage; expiresAt: number }>();
const pending = new Map<string, Promise<YouTubeSearchPage>>();
let windowEndsAt = 0;
let upstreamRequests = 0;

interface YouTubeSearchItem {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    channelTitle?: string;
    thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
  };
}

export class YouTubeSearchError extends Error {
  constructor(public readonly code: 'youtube_quota' | 'search_rate_limited', public readonly retryAfter?: number) {
    super(code);
  }
}

function youtubeThumbnail(value: unknown) {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    if (url.origin === 'https://i.ytimg.com' && !url.username && !url.password) return url.href;
  } catch {
    // Results with missing thumbnails use the same placeholder as failed images.
  }
}

async function fetchSearchPage(query: string, pageToken: string | undefined, apiKey: string): Promise<YouTubeSearchPage> {
  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.search = new URLSearchParams({
    part: 'snippet', type: 'video', q: query, maxResults: String(pageSize), key: apiKey,
    fields: 'nextPageToken,items(id/videoId,snippet(title,channelTitle,thumbnails(medium/url,default/url)))',
    ...(pageToken ? { pageToken } : {}),
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    const body = await response.json().catch(() => undefined);
    const reasons = body?.error?.errors;
    if (Array.isArray(reasons) && reasons.some((item) => ['quotaExceeded', 'dailyLimitExceeded'].includes(item?.reason))) {
      throw new YouTubeSearchError('youtube_quota');
    }
    if (response.status === 429 || (Array.isArray(reasons) && reasons.some((item) => ['rateLimitExceeded', 'userRateLimitExceeded'].includes(item?.reason)))) {
      throw new YouTubeSearchError('search_rate_limited');
    }
    throw new Error('YouTube search request failed');
  }

  const body = await response.json() as { items?: YouTubeSearchItem[]; nextPageToken?: string };
  if (!body || !Array.isArray(body.items)) throw new Error('Invalid YouTube search response');
  const items = body.items.flatMap((item) => {
    const videoId = item?.id?.videoId;
    const snippet = item?.snippet;
    if (typeof videoId !== 'string' || !videoIdPattern.test(videoId) || typeof snippet?.title !== 'string') return [];
    return [{
      videoId,
      title: snippet.title,
      channel: typeof snippet.channelTitle === 'string' ? snippet.channelTitle : '',
      thumbnail: youtubeThumbnail(snippet.thumbnails?.medium?.url) ?? youtubeThumbnail(snippet.thumbnails?.default?.url),
    }];
  });
  const nextPageToken = typeof body.nextPageToken === 'string' && body.nextPageToken !== pageToken
    ? body.nextPageToken : undefined;
  return { items, nextPageToken };
}

export async function searchYouTube(query: string, pageToken: string | undefined, apiKey: string) {
  const key = JSON.stringify([query, pageToken]);
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) return hit.page;
  cache.delete(key);

  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  if (windowEndsAt <= now) {
    windowEndsAt = now + rateWindow;
    upstreamRequests = 0;
  }
  if (upstreamRequests >= maxUpstreamRequests) {
    throw new YouTubeSearchError('search_rate_limited', Math.ceil((windowEndsAt - now) / 1000));
  }

  upstreamRequests++;
  const request = fetchSearchPage(query, pageToken, apiKey);
  pending.set(key, request);
  try {
    const page = await request;
    if (cache.size >= cacheLimit) cache.delete(cache.keys().next().value!);
    cache.set(key, { page, expiresAt: Date.now() + cacheLifetime });
    return page;
  } finally {
    pending.delete(key);
  }
}
