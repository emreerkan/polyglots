import { useCallback, useEffect, useState } from 'react'
import type { Settings, SystemInfo } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { SettingsProblem } from '../../broken-settings/index.js'
import { useApi } from '../../lib/use-api.js'
import { Button, Loaded, PageHeader, Tabs } from '../../ui/index.js'
import { About } from './About.js'
import { Ai } from './Ai.js'
import { AppTab } from './AppTab.js'
import { Files } from './Files.js'
import { LocaleTab } from './LocaleTab.js'
import { Replies, type Drafts } from './Replies.js'
import { strings } from './strings.js'
import type { SettingsProps } from './use-setting.js'

// Owner: Settings and About.

const TABS = ['locale', 'ai', 'files', 'replies', 'app', 'about'] as const
type TabId = (typeof TABS)[number]

/** /settings, with the part that is open in the address: /settings?tab=replies. */
export default function SettingsScreen() {
  const { query, navigate } = useRouter()
  const settings = useApi<Settings>('/api/settings', { on: ['settings'] })
  const system = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  const { reload: reloadSettings, error } = settings
  const { reload: reloadSystem } = system
  const reload = useCallback(() => {
    reloadSettings()
    reloadSystem()
  }, [reloadSettings, reloadSystem])
  // Somebody can break the file while this is open, and nothing tells of it.
  useEffect(() => {
    if (error !== undefined) reloadSystem()
  }, [error, reloadSystem])
  const isBroken = system.data?.hasBrokenSettings === true
  // Here and not in the part itself, which is taken away when another is
  // opened, and with it a text that somebody has written for ten minutes.
  const [drafts, setDrafts] = useState<Drafts>({})
  // With a broken file every other part has only the same refusal to show.
  const tabs = isBroken ? (['about'] as const) : TABS
  const open = tabs.find((id) => id === query.get('tab')) ?? tabs[0]

  const withSettings = (show: (props: SettingsProps) => React.ReactNode) => (
    <Loaded from={settings} label={strings.loading}>{(data) => show({ settings: data, reload: settings.reload })}</Loaded>
  )
  const parts: Record<TabId, React.ReactNode> = {
    // It asks for the locale by itself. Around it for a broken file, of which
    // the list of locales says nothing.
    locale: withSettings(() => <LocaleTab />),
    ai: withSettings((props) => <Ai {...props} />),
    files: <Files />,
    replies: <Replies drafts={drafts} setDrafts={setDrafts} user={withSettings} />,
    app: withSettings((props) => <AppTab {...props} />),
    // Without the settings: with a broken file of them, this is where the
    // person reads where that file is.
    about: <About />,
  }
  return (
    <>
      <PageHeader title={strings.title} actions={<Button href="/setup">{strings.setUp}</Button>}>{strings.what}</PageHeader>
      <SettingsProblem from={isBroken ? system.data : undefined} reload={reload} />
      <Tabs
        label={strings.title}
        value={open}
        onChange={(tab) => navigate(`/settings?tab=${tab}`, { replace: true })}
        tabs={tabs.map((id) => ({ id, label: strings.tabs[id], content: parts[id] }))}
      />
    </>
  )
}
