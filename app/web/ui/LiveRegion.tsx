import { useSyncExternalStore } from 'react'
import './base.css'

// Longer than any of them takes to be read. After that nobody is to find it
// again by reading through the page.
const KEPT_MS = 7000

interface Said {
  id: number
  text: string
}

let said: ReadonlyArray<Said> = []
let count = 0
const listeners = new Set<() => void>()

function change(next: ReadonlyArray<Said>): void {
  said = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/**
 * Has a screen reader read this out, when it is done with what it reads. A
 * Callout with `isAnnounced` does it by itself; a screen does not call this.
 */
export function announce(text: string): void {
  const one = { id: count++, text }
  change([...said, one])
  setTimeout(() => change(said.filter((other) => other !== one)), KEPT_MS)
}

/**
 * Where what is announced is written. The app has it once, around no screen
 * and at all times: a region that comes into the page together with its words
 * is passed over by some screen readers, and only words that are added to one
 * they know are read.
 */
export function LiveRegion() {
  const texts = useSyncExternalStore(subscribe, () => said)
  return (
    // The attribute is React Aria's own: a dialog hides the page from a screen
    // reader, and leaves what has it.
    <div className="ui-hidden" role="log" aria-live="polite" aria-relevant="additions" data-live-announcer>
      {texts.map(({ id, text }) => <div key={id}>{text}</div>)}
    </div>
  )
}
