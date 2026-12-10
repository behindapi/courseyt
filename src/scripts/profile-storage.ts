import { clearCoverStore, clearProfileCovers } from './cover-store';

export const usernameKey = 'courseyt.username';
export const maxUsernameLength = 40;
const profileIds = ['primary', 'secondary'] as const;
export const maxProfiles = profileIds.length;
type ProfileId = typeof profileIds[number];
type ProfileIdentity = { id: ProfileId; generation: number };
type Profile = ProfileIdentity & { username: string };
type Cleanup = { kind: 'profile'; profile: ProfileIdentity } | { kind: 'workspace' };
type Lifecycle = {
  generations: Record<ProfileId, number>;
  workspaceGeneration: number;
  cleanup?: Cleanup;
};

const primaryProfileId = profileIds[0];
const activeProfileKey = 'courseyt.active-profile';
const profilesLock = 'courseyt.profiles';
const lifecycleKey = 'courseyt.profile-lifecycle';
const appPrefix = 'courseyt.';
const legacyProfileKeys = new Set([usernameKey, 'courseyt.library', 'courseyt.last-save-course']);
const legacyProfilePrefixes = ['courseyt.import:', 'courseyt.import-last:', 'courseyt.progress:', 'courseyt.metadata:'];
let pageProfile: ProfileIdentity | undefined;

function readLifecycle(): Lifecycle {
  const saved = localStorage.getItem(lifecycleKey);
  return saved ? JSON.parse(saved) : { generations: { primary: 0, secondary: 0 }, workspaceGeneration: 0 };
}

function profilePrefix({ id, generation }: ProfileIdentity) {
  // Generation zero keeps both existing libraries in place. Reused slots get new keys.
  if (generation) return `courseyt.profile-data:${id}:${generation}:`;
  return id === primaryProfileId ? '' : 'courseyt.profile:secondary:';
}

function profileIdentity(id: ProfileId, state: Lifecycle): ProfileIdentity {
  return { id, generation: state.generations[id] };
}

function profileUsername(profile: ProfileIdentity) {
  return localStorage.getItem(profilePrefix(profile) + usernameKey)?.trim() ?? '';
}

function selectionKey({ id, generation }: ProfileIdentity) {
  return generation ? `${id}:${generation}` : id;
}

function profilesIn(state: Lifecycle): Profile[] {
  return profileIds.flatMap((id) => {
    const profile = profileIdentity(id, state);
    const username = profileUsername(profile);
    return username ? [{ ...profile, username }] : [];
  });
}

function selectedProfile(state: Lifecycle) {
  const profiles = profilesIn(state);
  try {
    const selection = sessionStorage.getItem(activeProfileKey);
    const match = profiles.find((profile) => selectionKey(profile) === selection);
    if (match) return match;
  } catch {
    // Use the first available profile when session storage is blocked.
  }
  return profiles[0] ?? profileIdentity(primaryProfileId, state);
}

function storageKeys(storage: Storage, matches: (key: string) => boolean) {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key !== null && matches(key)) keys.push(key);
  }
  return keys;
}

function clearSessionKeys(matches: (key: string) => boolean) {
  try {
    for (const key of storageKeys(sessionStorage, matches)) sessionStorage.removeItem(key);
  } catch {
    // Retired session keys cannot be used by the new profile generation.
  }
}

function clearProfileNotice(profile: ProfileIdentity) {
  clearSessionKeys((key) => key === profilePrefix(profile) + 'courseyt.import-details-notice');
}

function profileNavigation(state: Lifecycle) {
  const selected = selectedProfile(state);
  if (!profileUsername(selected)) {
    clearSessionKeys((key) => key === activeProfileKey);
    return '/';
  }
  try {
    sessionStorage.setItem(activeProfileKey, selectionKey(selected));
  } catch {
    // Navigation still falls back to the first remaining profile.
  }
  return '/courses/';
}

function activeScope(): ProfileIdentity {
  if (pageProfile) return pageProfile;
  let workspaceGeneration = 0;
  try {
    const state = readLifecycle();
    pageProfile = selectedProfile(state);
    workspaceGeneration = state.workspaceGeneration;
  } catch {
    // Keep the public catalog usable when browser storage is blocked.
    pageProfile = { id: primaryProfileId, generation: 0 };
  }
  const profile = pageProfile;
  let navigating = false;
  function refreshScope(checkSelection: boolean) {
    if (navigating) return;
    try {
      const state = readLifecycle();
      if (state.generations[profile.id] !== profile.generation) {
        if (state.workspaceGeneration !== workspaceGeneration) clearSessionKeys((key) => key.startsWith(appPrefix));
        else clearProfileNotice(profile);
        const destination = profileNavigation(state);
        navigating = true;
        location.replace(destination);
      } else if (checkSelection && selectionKey(selectedProfile(state)) !== selectionKey(profile)) {
        location.reload();
      }
    } catch {
      // Storage may be unavailable after returning to an open page.
    }
  }
  window.addEventListener('storage', (event) => {
    if (event.key === lifecycleKey) refreshScope(false);
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refreshScope(true);
  });
  return profile;
}

function requireCurrentScope(state: Lifecycle) {
  const profile = activeScope();
  if (state.generations[profile.id] !== profile.generation ||
    state.cleanup?.kind === 'workspace' ||
    (state.cleanup?.kind === 'profile' && state.cleanup.profile.id === profile.id)) {
    throw new Error('The library was removed or is being cleared');
  }
  return profile;
}

async function finishCleanup(state: Lifecycle) {
  const { cleanup } = state;
  if (!cleanup) return;
  if (cleanup.kind === 'workspace') {
    await clearCoverStore();
    for (const key of storageKeys(localStorage, (key) => key.startsWith(appPrefix) && key !== lifecycleKey)) {
      localStorage.removeItem(key);
    }
    clearSessionKeys((key) => key.startsWith(appPrefix));
  } else {
    const { profile } = cleanup;
    const prefix = profilePrefix(profile);
    await clearProfileCovers(prefix + '/courses/');
    const ownsKey = prefix
      ? (key: string) => key.startsWith(prefix)
      : (key: string) => legacyProfileKeys.has(key) || legacyProfilePrefixes.some((start) => key.startsWith(start));
    for (const key of storageKeys(localStorage, ownsKey)) localStorage.removeItem(key);
    clearProfileNotice(profile);
  }
  // Leave the generation counters behind so old tabs never regain access.
  const complete = { generations: state.generations, workspaceGeneration: state.workspaceGeneration };
  localStorage.setItem(lifecycleKey, JSON.stringify(complete));
}

async function useProfileLock<T>(operation: (state: Lifecycle) => Promise<T>): Promise<T> {
  if (!navigator.locks) throw new Error('Profile changes require browser lock support');
  return navigator.locks.request(profilesLock, async () => {
    await finishCleanup(readLifecycle());
    return operation(readLifecycle());
  });
}

export function initializeProfileStorage() {
  activeScope();
  try {
    if (readLifecycle().cleanup) void useProfileLock(async () => {}).catch(() => {});
  } catch {
    // A blocked browser can still open the catalog.
  }
}

export function activeProfileId(): ProfileId {
  return activeScope().id;
}

export function listProfiles(): Profile[] {
  return profilesIn(readLifecycle());
}

export async function createProfileForNavigation(value: string): Promise<Profile | undefined> {
  const username = value.trim();
  if (!username || username.length > maxUsernameLength) throw new Error('Invalid username');

  return useProfileLock(async (state) => {
    const profile = profileIds.map((id) => profileIdentity(id, state)).find((candidate) => !profileUsername(candidate));
    if (!profile) return;
    const previous = selectedProfile(state);
    const changesSelection = selectionKey(profile) !== selectionKey(previous);
    if (changesSelection) sessionStorage.setItem(activeProfileKey, selectionKey(profile));
    try {
      localStorage.setItem(profilePrefix(profile) + usernameKey, username);
    } catch (error) {
      if (changesSelection) sessionStorage.setItem(activeProfileKey, selectionKey(previous));
      throw error;
    }
    return { ...profile, username };
  });
}

export function selectProfileForNavigation(profile: ProfileIdentity) {
  if (readLifecycle().generations[profile.id] !== profile.generation || !profileUsername(profile)) {
    throw new Error('Profile not found');
  }
  activeScope();
  sessionStorage.setItem(activeProfileKey, selectionKey(profile));
}

export function removeProfileForNavigation(profile: ProfileIdentity) {
  return useProfileLock(async (state) => {
    if (state.generations[profile.id] === profile.generation && profileUsername(profile)) {
      const next = {
        ...state,
        generations: { ...state.generations, [profile.id]: profile.generation + 1 },
        cleanup: { kind: 'profile', profile } as const,
      };
      localStorage.setItem(lifecycleKey, JSON.stringify(next));
      await finishCleanup(next);
    }
    return profileNavigation(readLifecycle());
  });
}

export function workspaceGeneration() {
  return readLifecycle().workspaceGeneration;
}

export function resetWorkspaceForNavigation(confirmedGeneration: number) {
  return useProfileLock(async (state) => {
    if (state.workspaceGeneration !== confirmedGeneration) return profileNavigation(state);
    const next: Lifecycle = {
      generations: { primary: state.generations.primary + 1, secondary: state.generations.secondary + 1 },
      workspaceGeneration: state.workspaceGeneration + 1,
      cleanup: { kind: 'workspace' },
    };
    localStorage.setItem(lifecycleKey, JSON.stringify(next));
    await finishCleanup(next);
    return '/';
  });
}

export function profileStorageKey(key: string) {
  return profilePrefix(requireCurrentScope(readLifecycle())) + key;
}

export function videoCoverStorageKey(videoId: string) {
  const state = readLifecycle();
  requireCurrentScope(state);
  return state.workspaceGeneration ? `video:${state.workspaceGeneration}:${videoId}` : `video:${videoId}`;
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
    return storageKeys(localStorage, (key) => key.startsWith(scopedPrefix)).map((key) => key.slice(namespaceLength));
  },
};
