let database: Promise<IDBDatabase> | undefined;

export function openCoverDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('courseyt-covers', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('covers');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      database = undefined;
      reject(request.error);
    };
  });
  return database;
}

export async function useCoverStore<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openCoverDatabase();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction('covers', mode);
    const request = operation(transaction.objectStore('covers'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

export function clearCoverStore() {
  return useCoverStore('readwrite', (store) => store.clear());
}

export function clearProfileCovers(prefix: string) {
  // All cover keys with this prefix belong to the retired library.
  const keys = IDBKeyRange.bound(prefix, prefix + '\uffff', false, true);
  return useCoverStore('readwrite', (store) => store.delete(keys));
}
