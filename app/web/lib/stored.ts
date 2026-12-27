// What the browser keeps for the page between visits. A browser can refuse
// that, by a setting or in a private window, and then throws at every touch.
// The page works without it, so nobody who stores a thing has to think of it.

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** null forgets it. */
export function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // ignored: see above
  }
}

/** Hears of a value that another window of the same browser stores, never of this one's own. Returns the way to stop. */
export function onStoredElsewhere(key: string, listener: (value: string | null) => void): () => void {
  const hear = (event: StorageEvent): void => {
    if (event.key === key) listener(event.newValue)
  }
  window.addEventListener('storage', hear)
  return () => window.removeEventListener('storage', hear)
}
