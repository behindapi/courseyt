import type { ImportedVideo } from './imported-courses';

export function setupLessonNavigation(lesson: HTMLElement, select: (video: ImportedVideo, index: number) => void) {
  const nav = lesson.querySelector<HTMLElement>('[data-lesson-navigation]')!;
  const previous = nav.querySelector<HTMLElement>('[data-lesson-previous]')!;
  const next = nav.querySelector<HTMLElement>('[data-lesson-next]')!;
  const previousButton = previous.querySelector('button')!;
  const nextButton = next.querySelector('button')!;
  let videos: readonly ImportedVideo[] = [];
  let index = -1;

  function goTo(target: number) {
    const video = videos[target];
    if (index >= 0 && video) select(video, target);
  }

  previousButton.addEventListener('click', () => goTo(index - 1));
  nextButton.addEventListener('click', () => goTo(index + 1));

  return (entries: readonly ImportedVideo[] | undefined, active: number) => {
    videos = entries ?? [];
    index = active >= 0 && active < videos.length ? active : -1;
    const focused = document.activeElement;
    previous.hidden = index <= 0;
    next.hidden = index < 0 || index >= videos.length - 1;
    nav.hidden = previous.hidden && next.hidden;
    if (focused === previousButton && previous.hidden || focused === nextButton && next.hidden) {
      const replacement = !previous.hidden ? previousButton : !next.hidden ? nextButton : lesson.querySelector<HTMLButtonElement>('[data-play]');
      replacement?.focus({ preventScroll: true });
    }
  };
}
