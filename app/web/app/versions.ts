import { useEffect, useState } from 'react'
import type { UpdateAnswer, VersionInfo } from '../../src/serve/api-types.js'
import { onStoredElsewhere, readStored, store } from '../lib/stored.js'
import { useApi } from '../lib/use-api.js'
import type { UseNotice } from './notices.js'
import { strings } from './strings.js'

// The three versions that a window can hear of: the one that has taken over
// from the one whose page it shows, one that is installed and waits for its
// turn, and one that is out.

// The version that answered this page first, whose page it therefore is. For
// the page and not for the hook, which ends when the window has to sign in
// again, as it does after every start of a server.
let own: string | undefined

/** For tests, where one page follows another without a load. */
export const forgetVersion = (): void => void (own = undefined)

// At the end of a run too: one that waited for it can have its turn then.
const useVersions = (): VersionInfo | undefined => useApi<VersionInfo>('/api/system/version', { on: ['setup', 'jobs'] }).data

export const useVersion: UseNotice = () => {
  const versions = useVersions()
  if (versions === undefined) return undefined
  own ??= versions.version
  // Asked for and not done: there can be words in a field.
  if (versions.version !== own) {
    return { title: strings.updated(versions.version), text: strings.updatedWhat, action: { label: strings.reload, onPress: () => location.reload() } }
  }
  const { installed } = versions
  if (installed === undefined) return undefined
  return { title: strings.installed(installed.version), text: installed.waitsFor === undefined ? strings.installedReady : strings.installedWaits[installed.waitsFor] }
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
  if (data?.latest === undefined || versions === undefined || data.latest === closed) return undefined
  const { latest, page } = data
  return {
    title: strings.update(latest),
    text: strings.updateWhat(versions.version),
    action: { label: strings.updateHow, href: page },
    onDismiss: () => {
      store(UPDATE_KEY, latest)
      setClosed(latest)
    },
  }
}
