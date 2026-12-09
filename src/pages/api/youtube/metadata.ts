import type { APIRoute } from 'astro';
import { getSecret } from 'astro:env/server';
import { parseMetadataQuery, readYouTubeDetails, YouTubeRequestError } from '../../../server/youtube-metadata';

export const prerender = false;

const headers = { 'Cache-Control': 'no-store' };

export const POST: APIRoute = async ({ request }) => {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return Response.json({ error: 'Send the metadata request as JSON.' }, { status: 415, headers });
  }
  const query = parseMetadataQuery(await request.json().catch(() => undefined));
  if (!query) return Response.json({ error: 'Enter a YouTube playlist ID or a list of video IDs.' }, { status: 400, headers });

  const apiKey = getSecret('YOUTUBE_API_KEY')?.trim();
  if (!apiKey) {
    return Response.json({
      code: 'youtube_not_configured',
      error: 'Automatic titles and runtimes need a YouTube API key on the server.',
    }, { status: 503, headers });
  }

  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15000)]);
    const details = await readYouTubeDetails(query, apiKey, signal);
    return Response.json(details, { headers });
  } catch (error) {
    if (error instanceof YouTubeRequestError && error.status === 404 && 'playlistId' in query) {
      return Response.json({ error: 'This YouTube playlist is unavailable.' }, { status: 404, headers });
    }
    return Response.json({ error: 'YouTube details are temporarily unavailable. Try refreshing later.' }, { status: 502, headers });
  }
};
