import type { APIRoute } from 'astro';
import { getSecret } from 'astro:env/server';
import { maxYouTubeQueryLength } from '../../../data/youtube';
import { searchYouTube, YouTubeSearchError } from '../../../server/youtube-search';

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  const query = url.searchParams.get('q')?.trim();
  const pageToken = url.searchParams.get('pageToken') ?? undefined;
  if (!query || query.length > maxYouTubeQueryLength) {
    return Response.json({ error: `Enter a search of 1 to ${maxYouTubeQueryLength} characters.` }, { status: 400, headers });
  }
  if (pageToken !== undefined && !/^[A-Za-z0-9_=-]{1,512}$/.test(pageToken)) {
    return Response.json({ error: 'This result page is invalid. Submit your search again.' }, { status: 400, headers });
  }

  const apiKey = getSecret('YOUTUBE_API_KEY')?.trim();
  if (!apiKey) {
    return Response.json({ code: 'youtube_not_configured', error: 'YouTube search needs a server API key.' }, { status: 503, headers });
  }

  try {
    return Response.json(await searchYouTube(query, pageToken, apiKey), { headers });
  } catch (error) {
    if (error instanceof YouTubeSearchError) {
      if (error.retryAfter) headers.set('Retry-After', String(error.retryAfter));
      const message = error.code === 'youtube_quota' ? 'YouTube’s search quota has been reached. Try again later.'
        : 'Too many searches right now. Wait a moment and try again.';
      return Response.json({ code: error.code, error: message }, { status: 429, headers });
    }
    return Response.json({ error: 'YouTube search is temporarily unavailable. Try again.' }, { status: 502, headers });
  }
};
