interface YouTubePlayer {
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  destroy(): void;
}

interface YouTubeEvents {
  onReady: (event: { target: YouTubePlayer }) => void;
  onStateChange: (event: { data: number }) => void;
  onAutoplayBlocked: () => void;
  onError: () => void;
}

interface YouTubeAPI {
  Player: new (iframe: HTMLIFrameElement, options: { events: YouTubeEvents }) => YouTubePlayer;
}

declare global {
  interface Window {
    YT?: YouTubeAPI;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const youtubeOrigin = 'https://www.youtube.com';

function loadYouTubeAPI(signal: AbortSignal): Promise<YouTubeAPI> {
  return new Promise((resolve, reject) => {
    if (window.YT?.Player) {
      resolve(window.YT);
      return;
    }

    const script = document.createElement('script');

    function fail() {
      script.remove();
      delete window.onYouTubeIframeAPIReady;
      reject(new Error('The YouTube player could not load.'));
    }

    window.onYouTubeIframeAPIReady = () => {
      if (!window.YT?.Player) {
        fail();
        return;
      }

      signal.removeEventListener('abort', fail);
      delete window.onYouTubeIframeAPIReady;
      resolve(window.YT);
    };

    signal.addEventListener('abort', fail, { once: true });
    script.addEventListener('error', fail, { once: true });
    script.src = `${youtubeOrigin}/iframe_api`;
    script.async = true;
    document.head.append(script);
  });
}

export function setupLesson(lesson: HTMLElement) {
  const frame = lesson.querySelector<HTMLElement>('[data-player]')!;
  const poster = lesson.querySelector<HTMLElement>('[data-poster]')!;
  const play = lesson.querySelector<HTMLButtonElement>('[data-play]')!;
  const status = lesson.querySelector<HTMLElement>('[data-status]')!;
  const watch = lesson.querySelector<HTMLAnchorElement>('[data-watch]')!;
  const chapters = lesson.querySelectorAll<HTMLButtonElement>('[data-chapter]');
  const source = new URL(watch.href);

  let selectedTime = 0;
  let player: YouTubePlayer | undefined;
  let loading = false;
  let warmed = false;

  function warmConnection() {
    if (warmed) return;
    warmed = true;
    const hint = document.createElement('link');
    hint.rel = 'preconnect';
    hint.href = youtubeOrigin;
    document.head.append(hint);
  }

  play.addEventListener('pointerenter', warmConnection, { once: true });
  play.addEventListener('focus', warmConnection, { once: true });

  for (const chapter of chapters) {
    chapter.addEventListener('click', () => {
      selectedTime = Number(chapter.dataset.chapter);
      for (const button of chapters) button.removeAttribute('aria-current');
      chapter.setAttribute('aria-current', 'true');

      if (selectedTime) source.searchParams.set('t', `${selectedTime}s`);
      else source.searchParams.delete('t');
      watch.href = source.href;
      player?.seekTo(selectedTime, true);
    });
  }

  play.addEventListener('click', async () => {
    if (loading || player) return;
    loading = true;
    const start = selectedTime;
    const startMark = performance.mark('courseyt-play-requested');
    performance.clearMeasures('courseyt-click-to-playing');

    play.setAttribute('aria-disabled', 'true');
    frame.setAttribute('aria-busy', 'true');
    status.textContent = 'Loading video…';

    const iframe = document.createElement('iframe');
    iframe.title = `YouTube video · ${lesson.dataset.videoTitle}`;
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    const embed = new URL(`/embed/${lesson.dataset.video}`, youtubeOrigin);
    embed.search = new URLSearchParams({
      autoplay: '1',
      enablejsapi: '1',
      playsinline: '1',
      origin: location.origin,
      start: String(start),
    }).toString();
    iframe.src = embed.href;
    iframe.tabIndex = -1;
    frame.prepend(iframe);

    const controller = new AbortController();
    let instance: YouTubePlayer | undefined;
    let failed = false;

    function fail() {
      if (failed) return;
      failed = true;
      const hadFocus = document.activeElement === iframe;
      clearTimeout(timeout);
      controller.abort();
      instance?.destroy();
      iframe.remove();
      player = undefined;
      loading = false;
      frame.removeAttribute('aria-busy');
      poster.hidden = false;
      play.removeAttribute('aria-disabled');
      status.textContent = 'The video couldn’t load. Try Play again or watch on YouTube.';
      if (hadFocus) play.focus();
    }

    const timeout = window.setTimeout(fail, 20000);

    try {
      const api = await loadYouTubeAPI(controller.signal);
      if (failed) return;

      instance = new api.Player(iframe, {
        events: {
          onReady(event) {
            if (failed) return;
            clearTimeout(timeout);
            player = event.target;
            loading = false;
            iframe.removeAttribute('tabindex');
            if (document.activeElement === play) iframe.focus();
            poster.hidden = true;
            frame.removeAttribute('aria-busy');
            status.textContent = '';
            if (selectedTime !== start) player.seekTo(selectedTime, true);
          },
          onStateChange(event) {
            if (event.data === 1 && !failed && !performance.getEntriesByName('courseyt-click-to-playing').length) {
              performance.measure('courseyt-click-to-playing', { start: startMark.startTime, end: performance.now() });
              status.textContent = '';
            }
          },
          onAutoplayBlocked() {
            if (!failed) status.textContent = 'Press Play in the video player to start.';
          },
          onError: fail,
        },
      });
    } catch {
      fail();
    }
  });
}
