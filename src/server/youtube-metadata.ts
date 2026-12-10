import { chaptersFromDescription } from '../data/chapters';
import { playlistIdPattern, videoIdPattern, type MetadataQuery, type YouTubeSourceDetails, type YouTubeVideoDetails } from '../data/youtube';

interface PlaylistPage {
  items: { contentDetails?: { videoId?: string }; snippet?: { position?: number } }[];
  nextPageToken?: string;
}

interface VideoPage {
  items: {
    id: string;
    snippet?: YouTubeSourceDetails & {
      thumbnails?: Partial<Record<'maxres' | 'standard' | 'medium', { url: string }>>;
    };
    contentDetails?: { duration?: string };
    status?: { embeddable?: boolean; privacyStatus?: string };
  }[];
}

export class YouTubeRequestError extends Error {
  constructor(public status: number) {
    super('YouTube metadata request failed');
  }
}

export function parseMetadataQuery(value: unknown): MetadataQuery | undefined {
  if (!value || typeof value !== 'object') return;
  const { playlistId, videoIds, sourcePlaylistId, includeCover } = value as Record<string, unknown>;
  if (includeCover !== undefined && typeof includeCover !== 'boolean') return;
  const coverOption = includeCover === undefined ? {} : { includeCover };
  if (sourcePlaylistId !== undefined && (typeof sourcePlaylistId !== 'string' || !playlistIdPattern.test(sourcePlaylistId))) return;
  if (sourcePlaylistId === undefined && videoIds === undefined && typeof playlistId === 'string' && playlistIdPattern.test(playlistId)) {
    return { playlistId, ...coverOption };
  }
  if (playlistId === undefined && Array.isArray(videoIds) && videoIds.length &&
    videoIds.every((id) => typeof id === 'string' && videoIdPattern.test(id))) {
    return { videoIds, sourcePlaylistId, ...coverOption };
  }
}

function durationInSeconds(value?: string) {
  const parts = value?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!parts) return;
  const [days, hours, minutes, seconds] = parts.slice(1).map((part) => Number(part ?? 0));
  const duration = days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return Number.isSafeInteger(duration) && duration > 0 ? duration : undefined;
}

function sourceDetails(snippet?: YouTubeSourceDetails): YouTubeSourceDetails | undefined {
  if (!snippet) return;
  const title = snippet.title?.trim() || undefined;
  const description = snippet.description?.trim().slice(0, 600) || undefined;
  if (title || description) return { title, description };
}

async function readFirstVideoCover(video: VideoPage['items'][number], signal: AbortSignal) {
  const thumbnails = video.snippet?.thumbnails;
  const imageUrl = thumbnails?.maxres?.url ?? thumbnails?.standard?.url ?? thumbnails?.medium?.url;
  if (!imageUrl || video.status?.privacyStatus === 'private') return;
  try {
    const url = new URL(imageUrl);
    if (url.origin !== 'https://i.ytimg.com' || !url.pathname.startsWith(`/vi/${video.id}/`)) return;
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]), redirect: 'error' });
    if (!response.ok || response.headers.get('content-type') !== 'image/jpeg') return;
    const jpeg = await response.arrayBuffer();
    if (!jpeg.byteLength || jpeg.byteLength > 512 * 1024) return;
    let binary = '';
    for (const byte of new Uint8Array(jpeg)) binary += String.fromCharCode(byte);
    return { videoId: video.id, jpeg: btoa(binary) };
  } catch {
    // Thumbnail availability does not affect the rest of the import.
  }
}

export async function readYouTubeDetails(query: MetadataQuery, apiKey: string, signal: AbortSignal) {
  async function read<T>(resource: 'playlists' | 'playlistItems' | 'videos', params: Record<string, string>, requestSignal = signal): Promise<T> {
    const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
    url.search = new URLSearchParams({ ...params, key: apiKey }).toString();
    const response = await fetch(url, { signal: requestSignal });
    if (!response.ok) throw new YouTubeRequestError(response.status);
    return response.json();
  }

  async function playlistVideoIds(playlistId: string) {
    const entries: { videoId: string; position: number }[] = [];
    const pageTokens = new Set<string>();
    let pageToken: string | undefined;

    do {
      const page: PlaylistPage = await read('playlistItems', {
        part: 'contentDetails,snippet', playlistId, maxResults: '50',
        fields: 'nextPageToken,items(contentDetails/videoId,snippet/position)',
        ...(pageToken ? { pageToken } : {}),
      });
      for (const item of page.items) {
        const id = item.contentDetails?.videoId;
        if (id && videoIdPattern.test(id)) entries.push({ videoId: id, position: item.snippet?.position ?? entries.length });
      }
      pageToken = page.nextPageToken;
      if (pageToken) {
        if (pageTokens.has(pageToken)) throw new Error('YouTube repeated a playlist page');
        pageTokens.add(pageToken);
      }
    } while (pageToken);

    return entries.sort((a, b) => a.position - b.position).map(({ videoId }) => videoId);
  }

  const playlistId = 'playlistId' in query ? query.playlistId : query.sourcePlaylistId;
  const playlistDetails = playlistId && read<{ items: { snippet?: YouTubeSourceDetails }[] }>('playlists', {
    part: 'snippet', id: playlistId, fields: 'items(snippet(title,description))',
  }, AbortSignal.any([signal, AbortSignal.timeout(4000)]))
    .then((result) => sourceDetails(result.items[0]?.snippet)).catch(() => undefined);

  const ids = 'playlistId' in query ? await playlistVideoIds(query.playlistId) : query.videoIds;
  const unique = [...new Set(ids)];
  const metadata = new Map<string, YouTubeVideoDetails>();
  let cover: Promise<Awaited<ReturnType<typeof readFirstVideoCover>>> | undefined;

  for (let index = 0; index < unique.length; index += 50) {
    const result: VideoPage = await read('videos', {
      part: 'snippet,contentDetails,status', id: unique.slice(index, index + 50).join(','),
      fields: 'items(id,snippet(title,description,thumbnails(maxres/url,standard/url,medium/url)),contentDetails/duration,status(embeddable,privacyStatus))',
    });
    for (const video of result.items) {
      if (query.includeCover !== false && video.id === ids[0]) cover = readFirstVideoCover(video, signal);
      const duration = durationInSeconds(video.contentDetails?.duration);
      const chapters = chaptersFromDescription(video.snippet?.description, duration);
      metadata.set(video.id, {
        videoId: video.id,
        ...sourceDetails(video.snippet),
        duration,
        chapters: chapters.length ? chapters : undefined,
        availability: video.status?.privacyStatus === 'private' ? 'unavailable'
          : video.status?.embeddable === false ? 'youtube-only' : 'available',
      });
    }
  }

  const videos = ids.map((id): YouTubeVideoDetails => metadata.get(id) ?? { videoId: id, availability: 'unavailable' });
  return { videos, playlist: (await playlistDetails) || undefined, cover: await cover };
}
