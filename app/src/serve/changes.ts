import type { Changed } from './api-types.js'

/** Tells the open pages that something they show has changed. Jobs have their own way (JobManager.onChange). */
export interface Changes {
  tell(what: Changed): void
  subscribe(listener: (what: Changed) => void): () => void
}

export function createChanges(): Changes {
  const listeners = new Set<(what: Changed) => void>()
  return {
    tell: (what) => listeners.forEach((listener) => listener(what)),
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
