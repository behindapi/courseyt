export function setupCursorLight(light: HTMLElement) {
  const canTrack = matchMedia('(any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference)');
  let frame = 0;
  let idleTimer = 0;
  let x = 0;
  let y = 0;

  function hide() {
    cancelAnimationFrame(frame);
    clearTimeout(idleTimer);
    frame = 0;
    light.classList.remove('is-active');
  }

  function draw() {
    frame = 0;
    light.style.setProperty('--cursor-x', `${x}px`);
    light.style.setProperty('--cursor-y', `${y}px`);
    light.classList.add('is-active');
    idleTimer = window.setTimeout(hide, 450);
  }

  window.addEventListener('pointermove', (event) => {
    if (!canTrack.matches) return;
    if (event.pointerType === 'touch') return hide();
    x = event.clientX;
    y = event.clientY;
    clearTimeout(idleTimer);
    if (!frame) frame = requestAnimationFrame(draw);
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', hide, { passive: true });
  window.addEventListener('blur', hide);
  window.addEventListener('pagehide', hide);
  canTrack.addEventListener('change', hide);
}
