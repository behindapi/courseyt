import { playlistEntryKey } from './imported-courses';
import { courseProgressKey, readCourseProgress, readPlaylistProgress, saveCourseProgress, savePlaylistProgress } from './progress';
import { trackWatchedVideo } from './watched-video';

interface YouTubePlayer {
  cuePlaylist(options: { listType: 'playlist'; list: string }): void;
  getDuration(): number;
  getCurrentTime(): number;
  getPlaybackRate(): number;
  getPlaylist(): string[] | undefined;
  getPlaylistIndex(): number;
  loadPlaylist(options: { listType: 'playlist'; list: string; index: number; startSeconds: number }): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  destroy(): void;
}

interface YouTubeEvents {
  onReady: (event: { target: YouTubePlayer }) => void;
  onStateChange: (event: { data: number }) => void;
  onAutoplayBlocked: () => void;
  onError: (event: { data: number }) => void;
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
const watchSampleMs = 500;
let youtubeApi: Promise<YouTubeAPI> | undefined;

interface LessonOptions {
  playlist?: { id: string; path: string; startIndex?: number; startEntry?: string };
  resumeAt?: number;
  onPlaying?: () => void;
  onPlaylistUpdate?: (videos: string[], index: number, playVideoAt: (index: number) => void) => void;
  onPlaylistStartFailed?: (index: number, seconds: number) => boolean;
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
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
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

export function setupLesson(lesson: HTMLElement, {
  playlist, resumeAt, onPlaying, onPlaylistUpdate, onPlaylistStartFailed,
}: LessonOptions = {}) {
  const playlistId = playlist?.id;
  const listeners = new AbortController();
  const eventOptions = { signal: listeners.signal };
  const frame = lesson.querySelector<HTMLElement>('[data-player]')!;
  const poster = lesson.querySelector<HTMLElement>('[data-poster]')!;
  const play = lesson.querySelector<HTMLButtonElement>('[data-play]')!;
  const playLabel = play.querySelector<HTMLElement>('[data-play-label]')!;
  const status = lesson.querySelector<HTMLElement>('[data-status]')!;
  const complete = lesson.querySelector<HTMLButtonElement>('[data-mark-complete]')!;
  const completion = lesson.querySelector<HTMLElement>('[data-video-completed]')!;
  const watch = lesson.querySelector<HTMLAnchorElement>('[data-watch]')!;
  const source = new URL(watch.href);
  const progressKey = lesson.dataset.courseProgress!;
  let playlistProgress = playlist ? readPlaylistProgress(progressKey) : undefined;
  const savedPosition = typeof playlistProgress === 'object' ? playlistProgress : undefined;
  let activeIndex = playlist?.startIndex ?? savedPosition?.index ?? 0;
  let activeKey = playlist
    ? playlist.startEntry && courseProgressKey(playlist.path, playlist.startEntry)
    : progressKey;
  let lastSaved = activeKey ? readCourseProgress(activeKey) : undefined;
  let watched = activeKey ? trackWatchedVideo(activeKey) : undefined;
  const matchingPosition = savedPosition &&
    (savedPosition.entryKey ? savedPosition.entryKey === playlist?.startEntry : savedPosition.index === activeIndex)
    ? savedPosition : undefined;
  const initialPlaylistPosition = playlist?.startIndex !== undefined
    ? { index: activeIndex, seconds: typeof lastSaved === 'number' ? lastSaved :
      lastSaved === undefined ? matchingPosition?.seconds ?? 0 : 0 }
    : savedPosition && (savedPosition.index || savedPosition.seconds) ? savedPosition : undefined;

  let selectedTime = 0;
  let chapterSelected = false;
  let player: YouTubePlayer | undefined;
  let loading = false;
  let warmed = false;
  let hasPlayed = false;
  let playing = false;
  let nextSave = 0;
  let progressTimer: number | undefined;
  let releasePlayer: (() => void) | undefined;

  function highlightChapters(seconds: number) {
    let currentChapter: HTMLButtonElement | undefined;
    for (const chapter of lesson.querySelectorAll<HTMLButtonElement>('[data-chapter]')) {
      chapter.removeAttribute('aria-current');
      if (Number(chapter.dataset.chapter) <= seconds) currentChapter = chapter;
    }
    currentChapter?.setAttribute('aria-current', 'true');
  }

  function selectStart(seconds: number) {
    selectedTime = seconds;
    highlightChapters(seconds);
    if (seconds) source.searchParams.set('t', `${seconds}s`);
    else source.searchParams.delete('t');
    if (playlist) source.searchParams.set('index', String(activeIndex + 1));
    watch.href = source.href;
  }

  function renderCompletion() {
    const completed = lastSaved === 'completed';
    completion.hidden = !completed;
    complete.hidden = completed || !watched?.canComplete();
  }

  function syncPlaylistEntry() {
    if (!playlist || !player) return;
    const index = player.getPlaylistIndex();
    const videos = player.getPlaylist();
    const entry = videos && playlistEntryKey(videos, index);
    if (!videos || !entry) return;
    const key = courseProgressKey(playlist.path, entry);
    if (activeKey !== key) {
      watched?.save();
      activeKey = key;
      lastSaved = readCourseProgress(key);
      watched = trackWatchedVideo(key);
      renderCompletion();
    }
    if (activeIndex !== index) {
      chapterSelected = false;
      activeIndex = index;
      selectStart(0);
    }
    onPlaylistUpdate?.(videos, index, (next) => {
      const selected = playlistEntryKey(videos, next);
      if (!player || !selected || next === activeIndex) return;
      rememberProgress();
      playing = hasPlayed = false;
      watched?.breakPlayback();
      const saved = readCourseProgress(courseProgressKey(playlist.path, selected));
      player.loadPlaylist({ listType: 'playlist', list: playlist.id, index: next, startSeconds: typeof saved === 'number' ? saved : 0 });
    });
    return entry;
  }

  function rememberProgress() {
    watched?.save();
    if (!hasPlayed || !player) return;
    if (playlist && player.getPlaylistIndex() !== activeIndex) return;
    const seconds = Math.floor(player.getCurrentTime());
    if (!Number.isSafeInteger(seconds) || seconds < 0) return;
    if (playlist) {
      const entryKey = syncPlaylistEntry();
      if (entryKey && (typeof playlistProgress !== 'object' || playlistProgress.index !== activeIndex ||
        playlistProgress.seconds !== seconds || playlistProgress.entryKey !== entryKey)) {
        playlistProgress = { index: activeIndex, seconds, entryKey };
        savePlaylistProgress(progressKey, playlistProgress);
      }
    }
    if (activeKey && lastSaved !== 'completed' && seconds !== lastSaved && saveCourseProgress(activeKey, seconds)) {
      lastSaved = readCourseProgress(activeKey) ?? seconds;
    }
  }

  function samplePlayback() {
    if (!playing || !player) return;
    if (playlist && (!activeKey || player.getPlaylistIndex() !== activeIndex)) syncPlaylistEntry();
    const time = performance.now();
    if (watched && lastSaved !== 'completed') {
      const duration = player.getDuration();
      const wasHidden = complete.hidden;
      watched.sample(player.getCurrentTime(), duration, player.getPlaybackRate(), time);
      renderCompletion();
      if (wasHidden && !complete.hidden) watched.save();
    }
    if (time >= nextSave) {
      rememberProgress();
      nextSave = time + progressIntervalMs;
    }
  }

  function markCompleted() {
    if (!activeKey || !saveCourseProgress(activeKey, 'completed')) return false;
    lastSaved = 'completed';
    renderCompletion();
    return true;
  }

  renderCompletion();
  complete.addEventListener('click', () => {
    if (!watched?.canComplete() || lastSaved === 'completed') return;
    if (playlist && player && player.getPlaylistIndex() !== activeIndex) return;
    rememberProgress();
    if (markCompleted()) completion.focus();
    else status.textContent = 'Completion couldn’t be saved in this browser.';
  }, eventOptions);

  const resumePosition = resumeAt ?? (typeof lastSaved === 'number' ? lastSaved : 0);
  if (initialPlaylistPosition) {
    selectStart(initialPlaylistPosition.seconds);
    playLabel.textContent = initialPlaylistPosition.seconds || playlist?.startIndex === undefined
      ? `Resume video ${initialPlaylistPosition.index + 1}` : `Play video ${initialPlaylistPosition.index + 1}`;
  } else if (playlistProgress === 'completed') {
    playLabel.textContent = 'Replay playlist';
  } else if (playlistId) {
    playLabel.textContent = 'Play playlist';
  } else if (resumePosition) {
    selectStart(resumePosition);
    const minutes = Math.floor(resumePosition / 60);
    const seconds = String(resumePosition % 60).padStart(2, '0');
    playLabel.textContent = `Resume from ${minutes}:${seconds}`;
  } else if (lastSaved === 'completed') {
    playLabel.textContent = 'Replay video';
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

  lesson.addEventListener('click', (event) => {
    const chapter = (event.target as Element).closest<HTMLButtonElement>('[data-chapter]');
    if (!chapter) return;
    watched?.breakPlayback();
    chapterSelected = true;
    selectStart(Number(chapter.dataset.chapter));
    playLabel.textContent = 'Play video';
    player?.seekTo(selectedTime, true);
  }, eventOptions);

  async function startPlayback() {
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
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    const embed = new URL(playlistId ? '/embed' : `/embed/${lesson.dataset.video}`, youtubeOrigin);
    embed.search = new URLSearchParams({
      autoplay: initialPlaylistPosition || (playlistId && chapterSelected) ? '0' : '1',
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
    let started = false;

    releasePlayer = () => {
      if (failed) return;
      failed = true;
      clearTimeout(timeout);
      window.clearInterval(progressTimer);
      playing = hasPlayed = false;
      watched?.breakPlayback();
      controller.abort();
      instance?.destroy();
      iframe.remove();
      player = undefined;
      loading = false;
      frame.removeAttribute('aria-busy');
      poster.hidden = false;
      play.removeAttribute('aria-disabled');
    };

    function fail(code?: number) {
      if (failed) return;
      const hadFocus = document.activeElement === iframe;
      releasePlayer?.();
      if (hadFocus) play.focus();
      const embedBlocked = code === 101 || code === 150;
      if (!started && (embedBlocked || (code === undefined && instance)) &&
        onPlaylistStartFailed?.(activeIndex, selectedTime)) return;
      if (embedBlocked) {
        status.textContent = playlist
          ? 'YouTube blocked this playlist from playing here. Use Watch on YouTube.'
          : 'This video can only be played on YouTube. Use Watch on YouTube.';
      } else if (code === 100) {
        status.textContent = 'This video is private or has been removed from YouTube.';
      } else {
        status.textContent = 'The video couldn’t load. Try Play again or watch on YouTube.';
      }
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
            if (playlistId && (initialPlaylistPosition || chapterSelected)) {
              player.loadPlaylist({ listType: 'playlist', list: playlistId, index: activeIndex, startSeconds: selectedTime });
            } else if (selectedTime !== start) {
              player.seekTo(selectedTime, true);
            }
          },
          onStateChange(event) {
            if (failed) return;
            window.clearInterval(progressTimer);

            if (event.data === playerState.playing) {
              started = true;
              playing = hasPlayed = true;
              watched?.breakPlayback();
              if (playlist) syncPlaylistEntry();
              onPlaying?.();
              nextSave = performance.now() + progressIntervalMs;
              samplePlayback();
              progressTimer = window.setInterval(samplePlayback, watchSampleMs);
              if (!performance.getEntriesByName('courseyt-click-to-playing').length) {
                performance.measure('courseyt-click-to-playing', { start: startMark.startTime, end: performance.now() });
                status.textContent = '';
              }
            } else {
              if (!playlist || player?.getPlaylistIndex() === activeIndex) samplePlayback();
              playing = false;
              watched?.breakPlayback();
              if (event.data === playerState.ended && hasPlayed) {
                hasPlayed = false;
                watched?.save();
                markCompleted();
                const videos = playlist && player?.getPlaylist();
                const next = videos && playlistEntryKey(videos, activeIndex + 1);
                if (next) {
                  playlistProgress = { index: activeIndex + 1, seconds: 0, entryKey: next };
                  savePlaylistProgress(progressKey, playlistProgress);
                }
              } else if (event.data === playerState.paused) {
                rememberProgress();
              }
            }
          },
          onAutoplayBlocked() {
            if (!failed) status.textContent = 'Press Play in the video player to start.';
          },
          onError: ({ data }) => fail(data),
        },
      });
    } catch {
      fail();
    }
  }
  play.addEventListener('click', startPlayback, eventOptions);

  return {
    startPlayback,
    saveProgress: rememberProgress,
    updateChapters() {
      highlightChapters(player?.getCurrentTime() ?? selectedTime);
    },
    dispose() {
      watched?.save();
      listeners.abort();
      releasePlayer?.();
    },
  };
}
