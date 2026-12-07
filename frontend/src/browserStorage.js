// The browser can throw when accessing localStorage itself or calling its methods.

/** The stored string for key, or null when it is missing or storage is blocked. */
export function readLocal(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Stores value under key. Returns false when storage is blocked or full. */
export function writeLocal(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeLocal(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Remembered login preferences are optional.
  }
}
