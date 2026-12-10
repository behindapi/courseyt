import { profileStorage } from './profile-storage';
export const libraryStorageKey = 'courseyt.library';

export function readLibrary() {
  try {
    const value = JSON.parse(profileStorage.getItem(libraryStorageKey) ?? '{}');
    const keys = (list: unknown) => Array.isArray(list) ? list.filter((key): key is string => typeof key === 'string') : [];
    return { order: keys(value?.order), removed: keys(value?.removed), builtInDeleted: value?.builtInDeleted === true };
  } catch {
    return { order: [] as string[], removed: [] as string[], builtInDeleted: false };
  }
}
