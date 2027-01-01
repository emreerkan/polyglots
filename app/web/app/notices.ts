import type { CalloutProps, Tone } from '../ui/index.js'
import { useConnection } from './connection.js'
import { useUpdate, useVersion } from './versions.js'
import { useWhatsNew } from './whats-new.js'

// What the whole page has to say, on every screen, above it: that a new
// version is there, that polyglots is stopping, what is new. Not what belongs
// to one screen, which has a Callout, nor what may pass, which is a toast.
//
// Each has its source in a file of its own, a hook that gives the
// notice while there is one, and adds it to NOTICES. Nothing else has to know:
//
//   // web/app/new-version.ts
//   export const useNewVersion: UseNotice = () => {
//     const { data } = useApi<…>('/api/…', { on: ['setup'] })
//     return data?.isWaiting ? { text: strings.updateWaits } : undefined
//   }

export interface Notice {
  /** A few words, when the text is more than a sentence. */
  title?: string
  /** Several stand each on a line of its own. */
  text: string | readonly string[]
  tone?: Exclude<Tone, 'neutral'>
  /** For one that could be taken for another: these stand side by side, and several can name the same version. */
  icon?: NonNullable<CalloutProps['icon']>
  /** Where the person can do something about it, or what does it at once. */
  action?: { label: string; href: string } | { label: string; onPress: () => void; isPending?: boolean }
  /** Gives it a cross. The source must then not give it any more, and keeps that itself when it is to last. Without it the notice stays as long as it is so. */
  onDismiss?: () => void
}

/** Called at every drawing, as each hook is, whether there is a notice or not. */
export type UseNotice = () => Notice | undefined

/** From the top down: what the person has to know first. */
export const NOTICES: ReadonlyArray<UseNotice> = [useConnection, useVersion, useUpdate, useWhatsNew]
