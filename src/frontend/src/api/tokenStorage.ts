export const TOKEN_STORAGE_KEY = 'englishai_token';
export const DIALOGUE_STORAGE_KEY = 'englishai_speaking_dialogue_v1';
export const EXAM_SESSION_STORAGE_PREFIX = 'englishai_exam_session_v1:';

type UnauthorizedListener = () => void;
type LogoutListener = () => void;

let memoryToken: string | null = null;
const unauthorizedListeners = new Set<UnauthorizedListener>();
const logoutListeners = new Set<LogoutListener>();

export function getToken(): string | null {
  try {
    const stored = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    memoryToken = stored;
    return stored;
  } catch {
    return memoryToken;
  }
}

export function setToken(token: string): void {
  memoryToken = token;
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // Fallback to in-memory mirror when storage is unavailable
  }
}

export function clearToken(): void {
  memoryToken = null;
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Fallback to in-memory mirror when storage is unavailable
  }
}

export function subscribeUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function notifyUnauthorized(): void {
  for (const listener of unauthorizedListeners) {
    listener();
  }
}

export function subscribeLogout(listener: LogoutListener): () => void {
  logoutListeners.add(listener);
  return () => {
    logoutListeners.delete(listener);
  };
}

export function notifyLogout(): void {
  for (const listener of logoutListeners) {
    listener();
  }
}

export function clearPersistedDialogueStorage(): void {
  try {
    window.localStorage.removeItem(DIALOGUE_STORAGE_KEY);
  } catch {
    // Ignore storage errors cleanly.
  }
}

export function clearPersistedExamStorage(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(EXAM_SESSION_STORAGE_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors cleanly.
  }
}
