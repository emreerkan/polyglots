import Download from 'lucide-react/icons/download'
import RotateCcw from 'lucide-react/icons/rotate-ccw'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { UpdateAnswer, VersionInfo } from '../../src/serve/api-types.js'
import { api } from '../lib/api.js'
import { events } from '../lib/events.js'
import { onStoredElsewhere, readStored, store } from '../lib/stored.js'
import { useAction } from '../lib/use-action.js'
import { useApi } from '../lib/use-api.js'
import { expectVersion } from './connection.js'
import type { UseNotice } from './notices.js'
import { strings } from './strings.js'

// The three versions that a window can hear of: the one that has taken over
// from the one whose page it shows, one that is installed and waits for its
// turn, and one that is out.

// The build that answered this page first, whose page it therefore is. For
// the page and not for the hook, which ends when the window has to sign in
// again, as it does after every start of a server.
let own: string | undefined

/** For tests, where one page follows another without a load. */
export const forgetVersion = (): void => void (own = undefined)

// At the end of a run too: one that waited for it can have its turn then.
const useVersions = (): VersionInfo | undefined => useApi<VersionInfo>('/api/system/version', { on: ['setup', 'jobs'] }).data

const useIsConnected = (): boolean => useSyncExternalStore(events.onConnection, events.connection) === 'open'

/** Two builds can have the same number. */
const keyOf = ({ version, built }: VersionInfo): string => `${version} ${built ?? ''}`

export const useVersion: UseNotice = () => {
  const versions = useVersions()
  const isConnected = useIsConnected()
  // The first answer since the screens were drawn. When it is another version
  // already, the window was signed out by the start of that one: every screen
  // is new, with no words in a field, and the page is loaded again without a
  // question. Not when the answer changes later. A window can get its new
  // token from another one and keep its screens, with what is typed there.
  const first = useRef<string>(undefined)
  const now = versions && keyOf(versions)
  if (now !== undefined) first.current ??= now
  const isOther = now !== undefined && own !== undefined && now !== own
  const isFresh = isOther && first.current === now
  useEffect(() => {
    if (isFresh) location.reload()
  }, [isFresh])
  // For as long as the server says nothing new: what was in the way of one
  // press says nothing of the next.
  const pressedAt = useRef<VersionInfo>(undefined)
  const restart = useAction(() => {
    pressedAt.current = versions
    return api.post('/api/system/restart', {})
  })
  const starting = versions?.installed?.isStarting ? versions.installed.version : undefined
  // Kept when the connection goes, which is how a start goes on.
  useEffect(() => {
    if (isConnected && versions !== undefined) expectVersion(starting)
  }, [isConnected, versions, starting])
  if (versions === undefined) return undefined
  own ??= keyOf(versions)
  if (isOther) {
    if (isFresh) return undefined
    // Asked for and not done: there can be words in a field.
    return { title: strings.updated(versions.version), text: strings.updatedWhat, action: { label: strings.reload, onPress: () => location.reload() } }
  }
  const { installed } = versions
  // What was true of a server that is gone is not any more.
  if (installed === undefined || !isConnected) return undefined
  const { version, waitsFor } = installed
  // "1.17.0+7 is installed, 1.17.0+7 is still running" would say nothing.
  const isRebuilt = version === versions.version
  const title = isRebuilt ? strings.rebuilt(version) : strings.installed(version)
  if (installed.isStarting) return { title: strings.starting(version), text: strings.startingWhat, icon: RotateCcw }
  if (!installed.canRestart) return { title, text: waitsFor === undefined ? strings.installedReady : strings.installedWaits[waitsFor], tone: 'warn', icon: RotateCcw }
  if (waitsFor !== undefined) return { title, text: strings.restartWaits[waitsFor], tone: 'warn', icon: RotateCcw }
  const problem = (pressedAt.current === versions ? restart.problem : undefined) ?? (installed.hasFailed ? strings.restartFailed(versions.version) : undefined)
  return {
    title,
    text: problem ?? (isRebuilt ? strings.restartRebuilt : strings.restartReady(versions.version)),
    tone: 'warn',
    ...(problem === undefined ? { icon: RotateCcw } : {}),
    action: { label: strings.restart, onPress: () => void restart.run(), isPending: restart.isPending },
  }
}

export const UPDATE_KEY = 'polyglots-update-closed'

export const useUpdate: UseNotice = () => {
  // In the state as well, for a browser that keeps nothing.
  const [closed, setClosed] = useState(() => readStored(UPDATE_KEY))
  useEffect(() => onStoredElsewhere(UPDATE_KEY, setClosed), [])
  // The server asks at most once a day, whatever it is asked here. Again with
  // the setup, as when that version was installed meanwhile.
  const { data } = useApi<UpdateAnswer>('/api/system/update', { on: ['settings', 'setup', 'jobs'] })
  const versions = useVersions()
  // A server that stops may be making room for that very version.
  const isConnected = useIsConnected()
  if (!isConnected) return undefined
  if (data?.latest === undefined || versions === undefined || data.latest === closed) return undefined
  const { latest, page } = data
  return {
    title: strings.update(latest),
    text: strings.updateWhat(versions.version),
    // The colour for what waits for the person. What is done, as "What's new"
    // tells right after it, is green.
    tone: 'warn',
    icon: Download,
    action: { label: strings.updateHow, href: page },
    onDismiss: () => {
      store(UPDATE_KEY, latest)
      setClosed(latest)
    },
  }
}
