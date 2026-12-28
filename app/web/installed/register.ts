/**
 * Has the browser keep the page for a server that is gone (worker.ts). A
 * browser that has no such thing, or refuses it in a private window, shows its
 * own page then, and nothing else is missing.
 */
export function registerWorker(): void {
  // Without its cache, or the browser may go by an old worker for a day.
  navigator.serviceWorker?.register('/sw.js', { updateViaCache: 'none' }).catch(() => {})
}
