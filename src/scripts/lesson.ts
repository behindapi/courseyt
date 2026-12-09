import { readCourseProgress, readPlaylistProgress, saveCourseProgress, savePlaylistProgress } from './progress';

interface YouTubePlayer {
  cuePlaylist(options: { listType: 'playlist'; list: string }): void;
  getCurrentTime(): number;
  getPlaylist(): string[] | undefined;
  getPlaylistIndex(): number;
  loadPlaylist(options: { listType: 'playlist'; list: string; index: number; startSeconds: number }): void;
  playVideoAt(index: number): void;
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
let youtubeApi: Promise<YouTubeAPI> | undefined;

interface LessonOptions {
  playlistId?: string;
  playlistStartIndex?: number;
  onPlaying?: () => void;
  onPlaylistUpdate?: (videos: string[], index: number, playVideoAt: (index: number) => void) => void;
}

function loadYouTubeAPI(signal: AbortSignal): Promise<YouTubeAPI> {
  if (signal.aborted) return Promise.reject(signal.reason);
  if (window.YT?.Player) return Promise.resolve(window.YT);
  youtubeApi ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = window.setTimeout(fail, 20000);

    function fail() {
      window.clearTimeout(timeout);
      script.remove();
      delete window.onYouTubeIframeAPIReady;
      youtubeApi = undefined;
      reject(new Error('The YouTube player could not load.'));
    }

    window.onYouTubeIframeAPIReady = () => {
      if (!window.YT?.Player) {
        fail();
        return;
      }

      window.clearTimeout(timeout);
      delete window.onYouTubeIframeAPIReady;
      resolve(window.YT);
    };

    script.addEventListener('error', fail, { once: true });
    script.src = `${youtubeOrigin}/iframe_api`;
    script.async = true;
    document.head.append(script);
  });
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    youtubeApi!.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export async function loadPlaylistVideos(playlistId: string, preview: HTMLElement, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const iframe = document.createElement('iframe');
  const embed = new URL('/embed', youtubeOrigin);
  embed.search = new URLSearchParams({
    listType: 'playlist', list: playlistId, enablejsapi: '1', autoplay: '0', origin: location.origin,
  }).toString();
  iframe.title = 'Load videos from YouTube';
  iframe.src = embed.href;
  iframe.tabIndex = -1;
  preview.append(iframe);

  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const timeout = window.setTimeout(() => controller.abort(), 20000);
  let instance: YouTubePlayer | undefined;
  let poll: number | undefined;

  try {
    const api = await loadYouTubeAPI(controller.signal);
    return await new Promise<string[]>((resolve, reject) => {
      function fail() {
        reject(new Error('The YouTube playlist could not load.'));
      }

      if (controller.signal.aborted) return fail();
      controller.signal.addEventListener('abort', fail, { once: true });
      instance = new api.Player(iframe, {
        events: {
          onReady({ target }) {
            if (controller.signal.aborted) return;
            function checkVideos() {
              const videos = target.getPlaylist();
              if (!videos?.length) return false;
              resolve(videos);
              return true;
            }

            if (!checkVideos()) {
              target.cuePlaylist({ listType: 'playlist', list: playlistId });
              poll = window.setInterval(checkVideos, 150);
            }
          },
          onStateChange() {},
          onAutoplayBlocked() {},
          onError: fail,
        },
      });
    });
  } finally {
    signal?.removeEventListener('abort', cancel);
    window.clearTimeout(timeout);
    window.clearInterval(poll);
    instance?.destroy();
    iframe.remove();
  }
}

export function setupLesson(lesson: HTMLElement, { playlistId, playlistStartIndex, onPlaying, onPlaylistUpdate }: LessonOptions = {}) {
  const listeners = new AbortController();
  const eventOptions = { signal: listeners.signal };
  const frame = lesson.querySelector<HTMLElement>('[data-player]')!;
  const poster = lesson.querySelector<HTMLElement>('[data-poster]')!;
  const play = lesson.querySelector<HTMLButtonElement>('[data-play]')!;
  const playLabel = play.querySelector<HTMLElement>('[data-play-label]')!;
  const status = lesson.querySelector<HTMLElement>('[data-status]')!;
  const watch = lesson.querySelector<HTMLAnchorElement>('[data-watch]')!;
  const chapters = lesson.querySelectorAll<HTMLButtonElement>('[data-chapter]');
  const source = new URL(watch.href);
  const progressKey = lesson.dataset.courseProgress!;
  let lastSaved = playlistId ? undefined : readCourseProgress(progressKey);
  let playlistProgress = playlistId ? readPlaylistProgress(progressKey) : undefined;
  const initialPlaylistPosition = playlistStartIndex !== undefined
    ? { index: playlistStartIndex, seconds: typeof playlistProgress === 'object' && playlistProgress.index === playlistStartIndex ? playlistProgress.seconds : 0 }
    : typeof playlistProgress === 'object' && (playlistProgress.index || playlistProgress.seconds) ? playlistProgress : undefined;

  let selectedTime = 0;
  let player: YouTubePlayer | undefined;
  let loading = false;
  let warmed = false;
  let hasPlayed = false;
  let progressTimer: number | undefined;
  let releasePlayer: (() => void) | undefined;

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
    if (!Number.isSafeInteger(seconds) || seconds < 0) return;
    if (playlistId) {
      const index = player.getPlaylistIndex();
      const videos = player.getPlaylist();
      if (videos?.length && index >= 0) onPlaylistUpdate?.(videos, index, (next) => player?.playVideoAt(next));
      if (Number.isSafeInteger(index) && index >= 0 &&
        (typeof playlistProgress !== 'object' || playlistProgress.index !== index || playlistProgress.seconds !== seconds)) {
        playlistProgress = { index, seconds };
        savePlaylistProgress(progressKey, playlistProgress);
      }
    } else if (seconds !== lastSaved) {
      saveCourseProgress(progressKey, seconds);
      lastSaved = seconds;
    }
  }

  if (initialPlaylistPosition) {
    playLabel.textContent = initialPlaylistPosition.seconds || playlistStartIndex === undefined
      ? `Resume video ${initialPlaylistPosition.index + 1}` : `Play video ${initialPlaylistPosition.index + 1}`;
  } else if (playlistProgress === 'completed') {
    playLabel.textContent = 'Replay playlist';
  } else if (playlistId) {
    playLabel.textContent = 'Play playlist';
  } else if (lastSaved === 'completed') {
    playLabel.textContent = 'Replay video';
  } else if (lastSaved) {
    selectStart(lastSaved);
    const minutes = Math.floor(lastSaved / 60);
    const seconds = String(lastSaved % 60).padStart(2, '0');
    playLabel.textContent = `Resume from ${minutes}:${seconds}`;
  }

  window.addEventListener('pagehide', rememberProgress, eventOptions);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) rememberProgress();
  }, eventOptions);

  function warmConnection() {
    if (warmed) return;
    warmed = true;
    const hint = document.createElement('link');
    hint.rel = 'preconnect';
    hint.href = youtubeOrigin;
    document.head.append(hint);
  }

  play.addEventListener('pointerenter', warmConnection, { once: true, ...eventOptions });
  play.addEventListener('focus', warmConnection, { once: true, ...eventOptions });

  for (const chapter of chapters) {
    chapter.addEventListener('click', () => {
      selectStart(Number(chapter.dataset.chapter));
      playLabel.textContent = 'Play video';
      player?.seekTo(selectedTime, true);
    }, eventOptions);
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
    const embed = new URL(playlistId ? '/embed' : `/embed/${lesson.dataset.video}`, youtubeOrigin);
    embed.search = new URLSearchParams({
      autoplay: initialPlaylistPosition ? '0' : '1',
      enablejsapi: '1',
      playsinline: '1',
      origin: location.origin,
      start: String(start),
    }).toString();
    if (playlistId) {
      embed.searchParams.set('listType', 'playlist');
      embed.searchParams.set('list', playlistId);
    }
    iframe.src = embed.href;
    iframe.tabIndex = -1;
    frame.prepend(iframe);

    const controller = new AbortController();
    let instance: YouTubePlayer | undefined;
    let failed = false;

    releasePlayer = () => {
      if (failed) return;
      failed = true;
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
    };

    function fail() {
      if (failed) return;
      const hadFocus = document.activeElement === iframe;
      releasePlayer?.();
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
            if (playlistId && initialPlaylistPosition) {
              player.loadPlaylist({ listType: 'playlist', list: playlistId, index: initialPlaylistPosition.index, startSeconds: initialPlaylistPosition.seconds });
            } else if (selectedTime !== start) {
              player.seekTo(selectedTime, true);
            }
          },
          onStateChange(event) {
            if (failed) return;
            window.clearInterval(progressTimer);

            if (event.data === playerState.playing) {
              hasPlayed = true;
              onPlaying?.();
              if (playlistId) rememberProgress();
              progressTimer = window.setInterval(rememberProgress, progressIntervalMs);
              if (!performance.getEntriesByName('courseyt-click-to-playing').length) {
                performance.measure('courseyt-click-to-playing', { start: startMark.startTime, end: performance.now() });
                status.textContent = '';
              }
            } else if (event.data === playerState.paused) {
              rememberProgress();
            } else if (event.data === playerState.ended && hasPlayed) {
              hasPlayed = false;
              if (playlistId) {
                const listLength = player?.getPlaylist()?.length;
                const index = player?.getPlaylistIndex();
                if (listLength && index !== undefined && index >= 0) {
                  playlistProgress = index === listLength - 1 ? 'completed' : { index: index + 1, seconds: 0 };
                  savePlaylistProgress(progressKey, playlistProgress);
                }
              } else {
                saveCourseProgress(progressKey, 'completed');
                lastSaved = 'completed';
              }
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
  }, eventOptions);

  return {
    saveProgress: rememberProgress,
    dispose() {
      listeners.abort();
      releasePlayer?.();
    },
  };
}
