import type { Changed } from './api-types.js'

/** What the pages are told: that something is to be asked for again, or that the server stops. */
export type Told = Changed | 'stopping'

/** Tells the open pages that something they show has changed. Jobs have their own way (JobManager.onChange). */
export interface Changes {
  tell(what: Told): void
  subscribe(listener: (what: Told) => void): () => void
}

export function createChanges(): Changes {
  const listeners = new Set<(what: Told) => void>()
  return {
    tell: (what) => listeners.forEach((listener) => listener(what)),
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
