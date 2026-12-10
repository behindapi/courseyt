import type { YouTubeSearchPage, YouTubeSearchResult } from '../data/youtube';
import { setupCourseBookmark } from './course-bookmark';
import type { ImportedCourse } from './imported-courses';
import { readUsername } from './username';

export function setupCourseSearch(activeCourses: () => ImportedCourse[], refreshLibrary: () => void) {
  const search = document.querySelector<HTMLElement>('#course-search');
  if (!search) return;
  const header = search.closest<HTMLElement>('.header-inner')!;
  const openButton = search.querySelector<HTMLButtonElement>('.search-open')!;
  const closeButton = search.querySelector<HTMLButtonElement>('.search-close')!;
  const form = search.querySelector<HTMLFormElement>('.search-form')!;
  const input = search.querySelector<HTMLInputElement>('input')!;
  const panel = search.querySelector<HTMLElement>('.search-results')!;
  const list = search.querySelector<HTMLUListElement>('.search-result-list')!;
  const status = search.querySelector<HTMLElement>('.search-status')!;
  const more = search.querySelector<HTMLButtonElement>('.search-more')!;
  const template = search.querySelector<HTMLTemplateElement>('#course-search-result')!;
  const bookmark = setupCourseBookmark(search, activeCourses, refreshLibrary);
  const parser = new DOMParser();
  const seen = new Set<string>();
  let query = '';
  let nextPageToken: string | undefined;
  let request: AbortController | undefined;

  function showStatus(message: string, visuallyHidden = false) {
    status.classList.toggle('search-visually-hidden', visuallyHidden);
    status.textContent = message;
  }

  function resetResults() {
    list.replaceChildren();
    list.removeAttribute('aria-busy');
    seen.clear();
    more.hidden = true;
    more.removeAttribute('aria-disabled');
    nextPageToken = undefined;
    showStatus('');
    panel.scrollTop = 0;
  }

  function closeSearch(restoreFocus: boolean) {
    request?.abort();
    request = undefined;
    header.classList.remove('search-active');
    openButton.setAttribute('aria-expanded', 'false');
    openButton.hidden = false;
    form.hidden = panel.hidden = true;
    bookmark.close();
    input.value = query = '';
    resetResults();
    if (restoreFocus) openButton.focus();
  }

  function syncUsername() {
    search!.hidden = !readUsername();
    if (search!.hidden && !form.hidden) closeSearch(false);
  }

  function addResult(video: YouTubeSearchResult, saved: boolean) {
    const row = document.importNode(template.content, true);
    const link = row.querySelector<HTMLAnchorElement>('.search-video-link')!;
    const thumbnail = row.querySelector<HTMLImageElement>('img')!;
    const decode = (text: string) => parser.parseFromString(text.replaceAll('<', '&lt;'), 'text/html').body.textContent;
    link.href = `https://www.youtube.com/watch?v=${video.videoId}`;
    const title = decode(video.title) || 'YouTube video';
    row.querySelector('.search-video-title')!.textContent = title;
    row.querySelector('.search-video-channel')!.textContent = decode(video.channel);
    bookmark.attach(row.querySelector<HTMLButtonElement>('.search-bookmark')!, video.videoId, title, saved);
    if (video.thumbnail) {
      thumbnail.addEventListener('error', () => { thumbnail.hidden = true; });
      thumbnail.src = video.thumbnail;
      thumbnail.hidden = false;
    }
    list.append(row);
    return link;
  }

  async function loadPage(pageToken?: string) {
    request?.abort();
    const active = new AbortController();
    request = active;
    if (!pageToken) resetResults();
    panel.hidden = false;
    list.setAttribute('aria-busy', 'true');
    more.setAttribute('aria-disabled', 'true');
    showStatus(pageToken ? 'Loading more videos…' : 'Searching YouTube…');

    try {
      const params = new URLSearchParams({ q: query });
      if (pageToken) params.set('pageToken', pageToken);
      const response = await fetch(`/api/youtube/search/?${params}`, { signal: active.signal });
      const result = await response.json().catch(() => undefined) as (YouTubeSearchPage & { error?: string }) | undefined;
      if (active.signal.aborted) return;
      if (!response.ok || !Array.isArray(result?.items)) {
        showStatus(result?.error || 'YouTube search is temporarily unavailable. Try again.');
        return;
      }

      let firstNewLink: HTMLAnchorElement | undefined;
      const savedVideos = new Set(activeCourses().flatMap((course) => course.videos?.map((video) => video.videoId) ?? []));
      for (const video of result.items) {
        if (seen.has(video.videoId)) continue;
        seen.add(video.videoId);
        const link = addResult(video, savedVideos.has(video.videoId));
        firstNewLink ??= link;
      }
      nextPageToken = result.nextPageToken;
      if (document.activeElement === more) {
        if (firstNewLink) firstNewLink.focus();
        else if (!nextPageToken) input.focus();
      }
      more.hidden = !nextPageToken;
      const count = seen.size;
      if (!count) showStatus(`No videos found for “${query}”.`);
      else if (pageToken && !firstNewLink) showStatus('No additional videos on this page.');
      else showStatus(`${count} ${count === 1 ? 'video' : 'videos'} loaded.`, true);
    } catch {
      if (!active.signal.aborted) showStatus('Couldn’t reach YouTube search. Try again.');
    } finally {
      if (request === active) {
        request = undefined;
        list.removeAttribute('aria-busy');
        more.removeAttribute('aria-disabled');
      }
    }
  }

  openButton.addEventListener('click', () => {
    header.classList.add('search-active');
    openButton.setAttribute('aria-expanded', 'true');
    openButton.hidden = true;
    form.hidden = false;
    input.focus({ preventScroll: true });
  });
  closeButton.addEventListener('click', () => closeSearch(true));
  search.addEventListener('focusout', (event) => {
    if (!form.hidden && !bookmark.isOpen() && event.relatedTarget instanceof Node && !search.contains(event.relatedTarget)) closeSearch(false);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || form.hidden || bookmark.isOpen()) return;
    event.preventDefault();
    closeSearch(true);
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const term = input.value.trim();
    if (!term || (request && term === query)) return;
    query = term;
    void loadPage();
  });
  more.addEventListener('click', () => {
    if (nextPageToken && !request) void loadPage(nextPageToken);
  });

  syncUsername();
  window.addEventListener('pageshow', syncUsername);
  window.addEventListener('storage', syncUsername);
  return syncUsername;
}
