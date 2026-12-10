export const usernameKey = 'courseyt.username';
export const maxUsernameLength = 40;
const profileIds = ['primary', 'secondary'] as const;
export const maxProfiles = profileIds.length;
type ProfileId = typeof profileIds[number];
type Profile = { id: ProfileId; username: string };

const primaryProfileId = profileIds[0];
const activeProfileKey = 'courseyt.active-profile';
const profilesLock = 'courseyt.profiles';
const secondaryKeyPrefix = 'courseyt.profile:secondary:';
let pageProfileId: ProfileId | undefined;

function storageKey(key: string, id: ProfileId) {
  // The first profile owns the existing library in place, including guest data.
  return id === primaryProfileId ? key : secondaryKeyPrefix + key;
}

function profileUsername(id: ProfileId) {
  return localStorage.getItem(storageKey(usernameKey, id))?.trim() ?? '';
}

function selectedProfileId() {
  try {
    if (sessionStorage.getItem(activeProfileKey) === 'secondary' && profileUsername('secondary')) {
      return 'secondary';
    }
  } catch {
    // The public catalog is still available with storage disabled.
  }
  return primaryProfileId;
}

export function activeProfileId(): ProfileId {
  if (!pageProfileId) {
    // Keep in-flight work bound to the profile that opened this document.
    pageProfileId = selectedProfileId();
    window.addEventListener('pageshow', (event) => {
      if (event.persisted && selectedProfileId() !== pageProfileId) location.reload();
    });
  }
  return pageProfileId;
}

export function listProfiles(): Profile[] {
  return profileIds.flatMap((id) => {
    const username = profileUsername(id);
    return username ? [{ id, username }] : [];
  });
}

export async function createProfileForNavigation(value: string): Promise<Profile | undefined> {
  const username = value.trim();
  if (!username || username.length > maxUsernameLength) throw new Error('Invalid username');
  if (!navigator.locks) throw new Error('Profile creation requires browser lock support');

  return navigator.locks.request(profilesLock, () => {
    const id = profileIds.find((candidate) => !profileUsername(candidate));
    if (!id) return;
    const previous = activeProfileId();
    if (id !== previous) sessionStorage.setItem(activeProfileKey, id);
    try {
      localStorage.setItem(storageKey(usernameKey, id), username);
    } catch (error) {
      if (id !== previous) sessionStorage.setItem(activeProfileKey, previous);
      throw error;
    }
    return { id, username };
  });
}

export function selectProfileForNavigation(id: ProfileId) {
  if (!profileUsername(id)) throw new Error('Profile not found');
  activeProfileId();
  sessionStorage.setItem(activeProfileKey, id);
}

export function profileStorageKey(key: string) {
  return storageKey(key, activeProfileId());
}

export const profileStorage = {
  getItem(key: string) {
    return localStorage.getItem(profileStorageKey(key));
  },
  setItem(key: string, value: string) {
    localStorage.setItem(profileStorageKey(key), value);
  },
  removeItem(key: string) {
    localStorage.removeItem(profileStorageKey(key));
  },
  keys(prefix: string) {
    const scopedPrefix = profileStorageKey(prefix);
    const namespaceLength = scopedPrefix.length - prefix.length;
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith(scopedPrefix)) keys.push(key.slice(namespaceLength));
    }
    return keys;
  },
};
