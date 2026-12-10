import { profileStorage, usernameKey } from './profile-storage';

export function readUsername() {
  try {
    return profileStorage.getItem(usernameKey)?.trim() ?? '';
  } catch {
    return '';
  }
}
