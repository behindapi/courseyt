import { readCourseProgress, saveCourseProgress } from './progress';

interface YouTubePlayer {
  getCurrentTime(): number;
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
const playerState = { ended: 0, playing: 1, paused: 2 } as const;
const progressIntervalMs = 5000;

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
  const playLabel = play.querySelector<HTMLElement>('[data-play-label]')!;
  const status = lesson.querySelector<HTMLElement>('[data-status]')!;
  const watch = lesson.querySelector<HTMLAnchorElement>('[data-watch]')!;
  const chapters = lesson.querySelectorAll<HTMLButtonElement>('[data-chapter]');
  const source = new URL(watch.href);
  const progressKey = lesson.dataset.courseProgress!;
  let lastSaved = readCourseProgress(progressKey);

  let selectedTime = 0;
  let player: YouTubePlayer | undefined;
  let loading = false;
  let warmed = false;
  let hasPlayed = false;
  let progressTimer: number | undefined;

  function selectStart(seconds: number) {
    selectedTime = seconds;
    let currentChapter: HTMLButtonElement | undefined;
    for (const chapter of chapters) {
      chapter.removeAttribute('aria-current');
      if (Number(chapter.dataset.chapter) <= seconds) currentChapter = chapter;
    }
    currentChapter?.setAttribute('aria-current', 'true');

    if (seconds) source.searchParams.set('t', `${seconds}s`);
    else source.searchParams.delete('t');
    watch.href = source.href;
  }

  function rememberProgress() {
    if (!hasPlayed || !player) return;
    const seconds = Math.floor(player.getCurrentTime());
    if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds === lastSaved) return;
    saveCourseProgress(progressKey, seconds);
    lastSaved = seconds;
  }

  if (lastSaved === 'completed') {
    playLabel.textContent = 'Replay video';
  } else if (lastSaved) {
    selectStart(lastSaved);
    const minutes = Math.floor(lastSaved / 60);
    const seconds = String(lastSaved % 60).padStart(2, '0');
    playLabel.textContent = `Resume from ${minutes}:${seconds}`;
  }

  window.addEventListener('pagehide', rememberProgress);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) rememberProgress();
  });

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
      selectStart(Number(chapter.dataset.chapter));
      playLabel.textContent = 'Play video';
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
      window.clearInterval(progressTimer);
      hasPlayed = false;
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
            if (failed) return;
            window.clearInterval(progressTimer);

            if (event.data === playerState.playing) {
              hasPlayed = true;
              progressTimer = window.setInterval(rememberProgress, progressIntervalMs);
              if (!performance.getEntriesByName('courseyt-click-to-playing').length) {
                performance.measure('courseyt-click-to-playing', { start: startMark.startTime, end: performance.now() });
                status.textContent = '';
              }
            } else if (event.data === playerState.paused) {
              rememberProgress();
            } else if (event.data === playerState.ended && hasPlayed) {
              hasPlayed = false;
              saveCourseProgress(progressKey, 'completed');
              lastSaved = 'completed';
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
