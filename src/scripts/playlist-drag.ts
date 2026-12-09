export function setupPlaylistDrag(list: HTMLOListElement, move: (from: number, to: number) => void) {
  let drag: { pointer: number; from: number; y: number; start: number; target: number; row: HTMLLIElement } | undefined;
  let frame = 0;

  function clearMarkers() {
    for (const row of list.children) row.classList.remove('drag-source', 'drop-before', 'drop-after');
  }

  function position() {
    if (!drag) return;
    const rows = Array.from(list.children);
    const index = rows.findIndex((row) => {
      const rect = row.getBoundingClientRect();
      return drag!.y < rect.top + rect.height / 2;
    });
    const boundary = index < 0 ? rows.length : index;
    drag.target = boundary > drag.from ? boundary - 1 : boundary;

    clearMarkers();
    drag.row.classList.add('drag-source');
    if (drag.target !== drag.from) {
      if (index < 0) rows.at(-1)?.classList.add('drop-after');
      else rows[index].classList.add('drop-before');
    }
  }

  function tick() {
    if (!drag) return;
    const change = drag.y < 55 ? -10 : drag.y > innerHeight - 45 ? 10 : 0;
    if (change) window.scrollBy(0, change);
    position();
    frame = requestAnimationFrame(tick);
  }

  function finish(commit: boolean) {
    if (!drag) return;
    const { from, target } = drag;
    drag = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    clearMarkers();
    if (commit && from !== target) move(from, target);
  }

  list.addEventListener('pointerdown', (event) => {
    const handle = (event.target as Element).closest<HTMLButtonElement>('[data-drag-handle]');
    const row = handle?.closest('li');
    if (!handle || !row || row.parentElement !== list || event.button !== 0 || drag || list.children.length < 2) return;
    const from = Array.from(list.children).indexOf(row);
    drag = { pointer: event.pointerId, from, y: event.clientY, start: event.clientY, target: from, row };
    handle.setPointerCapture(event.pointerId);
  });

  list.addEventListener('pointermove', (event) => {
    if (drag?.pointer !== event.pointerId) return;
    drag.y = event.clientY;
    if (!frame && Math.abs(drag.y - drag.start) >= 5) tick();
  });

  list.addEventListener('pointerup', (event) => {
    if (drag?.pointer !== event.pointerId) return;
    if (frame) {
      drag.y = event.clientY;
      position();
    }
    finish(true);
  });

  for (const event of ['pointercancel', 'lostpointercapture'] as const) {
    list.addEventListener(event, (pointer) => {
      if (drag?.pointer === pointer.pointerId) finish(false);
    });
  }
}
