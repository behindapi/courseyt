const usernameKey = 'courseyt.username';

export function readUsername() {
  try {
    return localStorage.getItem(usernameKey)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function saveUsername(username: string) {
  try {
    localStorage.setItem(usernameKey, username);
  } catch {
    // Visitors can continue to the public catalog if storage is restricted.
  }
}
