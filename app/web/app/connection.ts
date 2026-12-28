import { useSyncExternalStore } from 'react'
import { events } from '../lib/events.js'
import type { UseNotice } from './notices.js'
import { strings } from './strings.js'

// The server under an open window can end: the person stops it, an update
// does, or the computer had enough. What is on the screen stays there, and
// every button on it fails, so the window says why, once, for all of them. It
// goes on by itself: the event stream asks again until somebody answers.

export const useConnection: UseNotice = () => {
  const connection = useSyncExternalStore(events.onConnection, events.connection)
  if (connection === 'stopping') return { title: strings.stopping, text: strings.stoppingWhat, tone: 'warn' }
  if (connection === 'gone') return { title: strings.notRunning, text: strings.notRunningWhat, tone: 'warn' }
  return undefined
}
