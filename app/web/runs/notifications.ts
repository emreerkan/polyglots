import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { JobInfo, RunInfo } from '../../src/serve/api-types.js'
import { useRouter } from '../app/router.js'
import { onStoredElsewhere, store } from '../lib/stored.js'
import { useApi } from '../lib/use-api.js'
import { runRow } from './run-row.js'
import { strings } from './strings.js'

// A notification of the system when a run has ended and the person is
// elsewhere. A run takes hours, and nobody watches it.
//
// It comes from the page itself and so needs the page to be open, behind
// others or minimised. One that comes with no page would need a service worker
// and a server that pushes.
//
// What it says stays on a screen that others may see, and in a list that the
// system keeps. So it has the name of the file or the project and how the run
// ended, and never the reason: that is what the run said, and can hold a
// string of the catalogue.

/** 'none': the browser has no notifications. */
export type Permission = NotificationPermission | 'none'

const listeners = new Set<() => void>()
const permission = (): Permission => (typeof Notification === 'undefined' ? 'none' : Notification.permission)

// It can be given in another window, or taken back in the settings of the
// browser, and nothing tells of either in every browser. Whoever comes back
// from there gives this window the focus.
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('focus', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('focus', listener)
  }
}

export const usePermission = (): Permission => useSyncExternalStore(subscribe, permission)

/** Asks the person, by the browser's own question. Only from a press on a button: browsers refuse it otherwise, some of them for good. */
export async function askPermission(): Promise<Permission> {
  await Notification.requestPermission()
  for (const listener of listeners) listener()
  return permission()
}

/** The last run whose end was seen by a window in front. */
export const SEEN_KEY = 'polyglots-run-seen'

// How long a window that is behind waits for that. Every window hears of the
// end in the same moment and asks for the list, which takes a part of it.
const OTHERS_MS = 1000

const isInFront = (): boolean => document.visibilityState === 'visible' && document.hasFocus()

function show(job: JobInfo, onPress: () => void): void {
  try {
    const { title, body } = strings.notification(job)
    // By its tag one takes the place of the other when several windows are
    // behind and each has shown its own.
    const notification = new Notification(title, { body, tag: `polyglots-run-${job.id}`, lang: 'en' })
    notification.onclick = () => {
      notification.close()
      onPress()
    }
  } catch {
    // Chrome on Android has the permission and still none without a service
    // worker. The run has its end in the list all the same.
  }
}

/** Shows a notification for every run that ends from now on while no window of polyglots is in front. For a component that is there on every screen, and only with the permission. */
export function useRunNotifications(): void {
  const { data: runs } = useApi<RunInfo[]>('/api/runs', { on: ['jobs'] })
  const { navigate } = useRouter()
  // Those that had ended when the list came last. By these and not by those
  // that went on: a review by the rules alone can begin and end between two
  // lists.
  const over = useRef<ReadonlySet<string>>(undefined)
  const seen = useRef(new Set<string>())
  const waiting = useRef(new Set<ReturnType<typeof setTimeout>>())

  useEffect(() => onStoredElsewhere(SEEN_KEY, (id) => void (id !== null && seen.current.add(id))), [])
  useEffect(() => {
    const timers = waiting.current
    return () => timers.forEach(clearTimeout)
  }, [])

  const tell = useCallback(
    (job: JobInfo) => {
      if (isInFront()) return store(SEEN_KEY, job.id)
      const timer = setTimeout(() => {
        waiting.current.delete(timer)
        if (seen.current.has(job.id) || isInFront()) return
        show(job, () => {
          window.focus()
          navigate(runRow(job).href!)
        })
      }, OTHERS_MS)
      waiting.current.add(timer)
    },
    [navigate],
  )

  useEffect(() => {
    if (runs === undefined) return
    const ended = runs.filter((run): run is JobInfo => !('elsewhere' in run) && run.endedAt !== undefined)
    const before = over.current
    over.current = new Set(ended.map(({ id }) => id))
    if (before !== undefined) ended.filter(({ id }) => !before.has(id)).forEach(tell)
  }, [runs, tell])
}
