import type { DataClient } from '../../data/download.js'
import type { Manifest } from '../../data/manifest.js'
import type { Services } from '../services.js'

// What polyglots-data publishes, asked once and kept. Whether there is a
// memory for the locale decides if the setup is complete, and that is a
// question for the network. So the setup's screen asks it, and /api/system/info,
// which the whole page waits for, only uses an answer that is there.

// The server can stay up for days, and a new build may have a locale's memory
// that the last one did not.
const KEPT_MS = 10 * 60_000

interface Kept {
  // The last answer, which stays when a later question fails.
  manifest?: Manifest
  at: number
  asking?: Promise<Manifest>
}

const kept = new WeakMap<Services, Kept>()

/** The last answer, or undefined when nobody has asked or none came. */
export const knownManifest = (services: Services): Manifest | undefined => kept.get(services)?.manifest

/** The last answer while it is not old, and so what a new question would get. */
export function freshManifest(services: Services): Manifest | undefined {
  const own = kept.get(services)
  return own !== undefined && Date.now() - own.at < KEPT_MS ? own.manifest : undefined
}

/** Asks, unless there is an answer that is not old. Rejects when polyglots-data cannot be read, and the next call asks again. */
export function askManifest(services: Services): Promise<Manifest> {
  const own = kept.get(services) ?? { at: 0 }
  kept.set(services, own)
  const fresh = freshManifest(services)
  if (fresh !== undefined) return Promise.resolve(fresh)
  own.asking ??= services.dataClient
    .manifest()
    .then((manifest) => {
      const isFirst = own.manifest === undefined
      own.manifest = manifest
      own.at = Date.now()
      // The sidebar has counted without it.
      if (isFirst) services.changes.tell('setup')
      return manifest
    })
    .finally(() => delete own.asking)
  return own.asking
}

/** A client that has its manifest already, so that a fetch does not ask for it again. */
export const clientWith = (services: Services, manifest: Manifest): DataClient => ({ ...services.dataClient, manifest: async () => manifest })
