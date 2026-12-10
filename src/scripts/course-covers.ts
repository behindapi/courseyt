import { course as systemDesign, posterUrl } from '../data/course';
import { coverPresets, coverPresetUrl, type CoverPresetId } from '../data/cover-presets';
import { profileStorageKey } from './profile-storage';

export type CourseCover = Blob | { preset: CoverPresetId };
export const coverImageWidth = 960;
export const coverImageHeight = 540;

const supportedImageTypes = ['image/jpeg', 'image/png', 'image/webp'];
const videoCoverMaxAge = 30 * 24 * 60 * 60 * 1000;
const localVideoCovers = new Map<string, string>(systemDesign.lessons.map((lesson) => [lesson.videoId, posterUrl(lesson)]));
const videoCoverRequests = new WeakMap<HTMLImageElement, object>();
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('courseyt-covers', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('covers');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function useCoverStore<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction('covers', mode);
    const request = operation(transaction.objectStore('covers'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

function showCover(image: HTMLImageElement, cover?: Blob | string) {
  if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src);
  if (cover) image.src = typeof cover === 'string' ? cover : URL.createObjectURL(cover);
  else image.removeAttribute('src');
  image.hidden = !cover;
}

export async function saveVideoCover(videoId: string, jpeg: string) {
  try {
    const bytes = Uint8Array.from(atob(jpeg), (character) => character.charCodeAt(0));
    const cover = new Blob([bytes], { type: 'image/jpeg' });
    await useCoverStore('readwrite', (store) => store.put({ cover, fetchedAt: Date.now() }, `video:${videoId}`));
  } catch {
    // Course details remain available if the thumbnail could not be stored.
  }
}

export async function loadVideoCover(image: HTMLImageElement, videoId?: string) {
  if (image.dataset.videoId !== videoId) showCover(image);
  image.dataset.videoId = videoId ?? '';
  if (!videoId) return;

  const request = {};
  videoCoverRequests.set(image, request);
  let cover: Blob | undefined;
  try {
    const cached = await useCoverStore('readonly', (store) => store.get(`video:${videoId}`));
    if (cached?.cover instanceof Blob && Date.now() - cached.fetchedAt < videoCoverMaxAge) cover = cached.cover;
  } catch {
    // A bundled thumbnail can still be used if browser storage is unavailable.
  }
  if (image.dataset.videoId !== videoId || videoCoverRequests.get(image) !== request) return;
  showCover(image, cover);
  const bundled = localVideoCovers.get(videoId);
  if (!cover && bundled) {
    image.src = bundled;
    image.hidden = false;
  }
}

export async function readStoredCourseCover(key: string): Promise<CourseCover | undefined> {
  const scopedKey = profileStorageKey(key);
  const value = await useCoverStore('readonly', (store) => store.get(scopedKey));
  if (value instanceof Blob) return value;
  const preset = coverPresets.find(({ id }) => id === value?.preset);
  if (preset) return { preset: preset.id };
}

async function readCourseCover(key: string) {
  try {
    return await readStoredCourseCover(key);
  } catch {
    // The default image remains available when browser storage is blocked.
  }
}

function showCourseCover(image: HTMLImageElement, cover?: CourseCover) {
  showCover(image, cover instanceof Blob ? cover : cover && coverPresetUrl(cover.preset));
}

export async function loadCourseCover(image: HTMLImageElement, key: string) {
  const cover = await readCourseCover(key);
  showCourseCover(image, cover);
  return Boolean(cover);
}

export async function deleteCourseCover(key: string) {
  const scopedKey = profileStorageKey(key);
  await useCoverStore('readwrite', (store) => store.delete(scopedKey));
}

export async function restoreCourseCovers(covers: ReadonlyMap<string, CourseCover>, writeLibrary: () => void) {
  if (!covers.size) {
    writeLibrary();
    return 0;
  }

  const db = await openDatabase();
  return new Promise<number>((resolve, reject) => {
    const transaction = db.transaction('covers', 'readwrite');
    const store = transaction.objectStore('covers');
    let remaining = covers.size;
    const missing = new Map<string, CourseCover>();
    let writeError: unknown;
    transaction.oncomplete = () => resolve(missing.size);
    transaction.onabort = () => reject(writeError ?? transaction.error);

    for (const [key, cover] of covers) {
      const scopedKey = profileStorageKey(key);
      const existing = store.getKey(scopedKey);
      existing.onsuccess = () => {
        if (existing.result === undefined) missing.set(scopedKey, cover);
        if (--remaining !== 0) return;
        try {
          for (const [missingKey, missingCover] of missing) store.add(missingCover, missingKey);
          // Apply local storage writes while the cover transaction can still be aborted.
          writeLibrary();
        } catch (error) {
          writeError = error;
          transaction.abort();
        }
      };
    }
  });
}

async function resizeCover(file: File) {
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = coverImageWidth;
    canvas.height = coverImageHeight;
    const context = canvas.getContext('2d')!;
    const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    context.fillStyle = '#160f15';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((cover) => cover ? resolve(cover) : reject(new Error('Image failed to encode')), 'image/jpeg', 0.85);
    });
  } finally {
    image.close();
  }
}

export function setupCoverPicker(dialog: HTMLDialogElement) {
  const form = dialog.querySelector('form')!;
  const options = form.querySelector('fieldset')!;
  const radios = Array.from(options.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
  const input = form.querySelector<HTMLInputElement>('input[type="file"]')!;
  const apply = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const upload = form.querySelector<HTMLButtonElement>('[data-cover-upload]')!;
  const reset = form.querySelector<HTMLButtonElement>('[data-cover-reset]')!;
  const close = form.querySelector<HTMLButtonElement>('[data-cover-close]')!;
  const feedback = form.querySelector<HTMLElement>('.cover-picker-status')!;
  const scroll = form.querySelector<HTMLElement>('.cover-picker-scroll')!;
  let active: {
    change: HTMLButtonElement;
    image: HTMLImageElement;
    key: string;
    status: HTMLElement;
    cover?: CourseCover;
  } | undefined;
  let busy = false;
  const selectedId = () => radios.find((radio) => radio.checked)?.value;

  function syncButtons() {
    const selected = selectedId();
    const current = active?.cover;
    const currentPreset = current && !(current instanceof Blob) ? current.preset : undefined;
    apply.disabled = busy || !selected || selected === currentPreset;
    reset.hidden = !current;
    options.disabled = upload.disabled = reset.disabled = close.disabled = busy;
  }

  async function updateCover(choice?: { preset: CoverPresetId } | File) {
    const target = active;
    if (!target || busy) return;
    const previousFocus = dialog.querySelector<HTMLElement>(':focus');
    busy = true;
    feedback.textContent = choice ? 'Saving cover…' : 'Restoring default cover…';
    syncButtons();
    try {
      const cover = choice instanceof File ? await resizeCover(choice) : choice;
      if (cover) {
        const key = profileStorageKey(target.key);
        await useCoverStore('readwrite', (store) => store.put(cover, key));
      } else {
        await deleteCourseCover(target.key);
      }
      target.cover = cover;
      showCourseCover(target.image, cover);
      target.status.textContent = cover ? 'Cover saved in this browser.' : 'Default cover restored.';
      dialog.close();
    } catch {
      feedback.textContent = choice
        ? 'The image couldn’t be saved. Check the image and browser storage, then try again.'
        : 'The cover couldn’t be reset. Try again.';
    } finally {
      busy = false;
      syncButtons();
      if (dialog.open) previousFocus?.focus({ preventScroll: true });
    }
  }

  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    active?.change.focus({ preventScroll: true });
    active = undefined;
  });
  options.addEventListener('change', syncButtons);
  upload.addEventListener('click', () => input.click());
  reset.addEventListener('click', () => void updateCover());
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (apply.disabled) return;
    const value = selectedId();
    const chosen = coverPresets.find(({ id }) => id === value);
    if (chosen) void updateCover({ preset: chosen.id });
  });

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!supportedImageTypes.includes(file.type)) {
      feedback.textContent = 'Choose a JPG, PNG, or WebP image.';
      return;
    }
    void updateCover(file);
  });

  return (change: HTMLButtonElement, image: HTMLImageElement, key: string, status: HTMLElement) => {
    const target: NonNullable<typeof active> = { change, image, key, status };
    async function reloadCover() {
      change.disabled = true;
      const cover = await readCourseCover(key);
      target.cover = cover;
      showCourseCover(image, cover);
      change.disabled = false;
      if (active === target) syncButtons();
    }
    void reloadCover();
    change.addEventListener('click', () => {
      if (dialog.open) return;
      active = target;
      const current = target.cover;
      for (const radio of radios) radio.checked = !!current && !(current instanceof Blob) && radio.value === current.preset;
      feedback.textContent = '';
      scroll.scrollTop = 0;
      syncButtons();
      dialog.showModal();
    });
    return reloadCover;
  };
}
