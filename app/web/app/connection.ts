import { useEffect, useState, useSyncExternalStore } from 'react'
import { events } from '../lib/events.js'
import type { UseNotice } from './notices.js'
import { strings } from './strings.js'

// The server under an open window can end: the person stops it, an update
// does, or the computer had enough. What is on the screen stays there, and
// every button on it fails, so the window says why, once, for all of them. It
// goes on by itself: the event stream asks again until somebody answers.

// The version that was starting when the connection went. Between the two
// servers there is none for a few seconds, and "not running, open it from its
// shortcut" would have the person start a third.
let expected: { version: string; until: number } | undefined
// The new one reads the person's shell first, and a virus scanner may read it.
const PATIENCE_MS = 30_000

/** From useVersion, for as long as the server says that another is starting. */
export const expectVersion = (version: string | undefined): void => void (expected = version === undefined ? undefined : { version, until: 0 })

export const useConnection: UseNotice = () => {
  const connection = useSyncExternalStore(events.onConnection, events.connection)
  const [, drawAgain] = useState(0)
  useEffect(() => {
    if (connection === 'open' || expected === undefined) return
    expected.until ||= Date.now() + PATIENCE_MS
    const timer = setTimeout(() => {
      expected = undefined
      drawAgain((n) => n + 1)
    }, expected.until - Date.now())
    return () => clearTimeout(timer)
  }, [connection])
  if (connection === 'open') return undefined
  if (expected !== undefined) return { title: strings.starting(expected.version), text: strings.startingWhat }
  if (connection === 'stopping') return { title: strings.stopping, text: strings.stoppingWhat, tone: 'warn' }
  return { title: strings.notRunning, text: strings.notRunningWhat, tone: 'warn' }
}
