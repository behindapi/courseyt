const supportedImageTypes = ['image/jpeg', 'image/png', 'image/webp'];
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

function showCover(image: HTMLImageElement, cover?: Blob) {
  if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src);
  if (cover) image.src = URL.createObjectURL(cover);
  else image.removeAttribute('src');
  image.hidden = !cover;
}

export async function loadCourseCover(image: HTMLImageElement, key: string) {
  try {
    const value = await useCoverStore('readonly', (store) => store.get(key));
    const cover = value instanceof Blob ? value : undefined;
    showCover(image, cover);
    return Boolean(cover);
  } catch {
    return false;
  }
}

async function resizeCover(file: File) {
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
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

export async function setupCoverEditor(editor: HTMLElement, image: HTMLImageElement, key: string) {
  const input = editor.querySelector<HTMLInputElement>('input')!;
  const change = editor.querySelector<HTMLButtonElement>('[data-cover-change]')!;
  const reset = editor.querySelector<HTMLButtonElement>('[data-cover-reset]')!;
  const status = editor.querySelector<HTMLElement>('[data-cover-status]')!;

  reset.hidden = !(await loadCourseCover(image, key));
  editor.hidden = false;
  change.addEventListener('click', () => input.click());

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!supportedImageTypes.includes(file.type)) {
      status.textContent = 'Choose a JPG, PNG, or WebP image.';
      return;
    }

    change.disabled = reset.disabled = true;
    try {
      const cover = await resizeCover(file);
      await useCoverStore('readwrite', (store) => store.put(cover, key));
      showCover(image, cover);
      reset.hidden = false;
      status.textContent = 'Cover saved in this browser.';
    } catch {
      status.textContent = 'The image couldn’t be saved. Check the image and browser storage, then try again.';
    } finally {
      change.disabled = reset.disabled = false;
    }
  });

  reset.addEventListener('click', async () => {
    change.disabled = reset.disabled = true;
    try {
      await useCoverStore('readwrite', (store) => store.delete(key));
      showCover(image);
      reset.hidden = true;
      status.textContent = 'Default cover restored.';
    } catch {
      status.textContent = 'The cover couldn’t be reset.';
    } finally {
      change.disabled = reset.disabled = false;
      if (reset.hidden) change.focus();
    }
  });
}
