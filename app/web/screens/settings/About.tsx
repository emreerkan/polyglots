import { useState } from 'react'
import type { AboutInfo } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { useApi } from '../../lib/use-api.js'
import { Actions, Button, Callout, Dialog, ExternalLink, Loaded, Panel, TextField } from '../../ui/index.js'
import { useShowFolder } from './ShowFolder.js'
import { strings } from './strings.js'

export function About() {
  const about = useApi<AboutInfo>('/api/settings/about')
  return (
    <>
      <Loaded from={about} label={strings.loadingAbout}>
        {({ version, settingsFolder, dataFolder }) => (
          <>
            <Panel title="polyglots" note={strings.version(version)}>
              <p>{strings.aboutWhat}</p>
              {strings.links.map(({ label, href }) => <p key={href}><ExternalLink href={href}>{label}</ExternalLink></p>)}
            </Panel>
            <Panel title={strings.foldersTitle}>
              <Folder folder="settings" what={strings.settingsFolder} short={strings.settingsFolderShort} path={settingsFolder} />
              <Folder folder="data" what={strings.dataFolder} short={strings.dataFolderShort} path={dataFolder} />
            </Panel>
          </>
        )}
      </Loaded>
      <Licence />
    </>
  )
}

function Folder({ folder, what, short, path }: { folder: 'settings' | 'data'; what: string; short: string; path: string }) {
  const show = useShowFolder(folder, strings.showFolder(short))
  return (
    <>
      <p>{what}<br /><bdi dir="auto"><code>{path}</code></bdi></p>
      <Actions>{show.button}</Actions>
      {show.problem}
    </>
  )
}

function Licence() {
  const [notices, setNotices] = useState<string>()
  // Read into the page and not opened by a link: it is a file of polyglots
  // itself, and in the installed window there would be no way back from it.
  const show = useAction(async () => setNotices(await (await api.blob('/THIRD-PARTY-NOTICES.txt')).text()))
  return (
    <Panel title={strings.licenceTitle}>
      <p>{strings.licenceBefore}<ExternalLink href={strings.licenceHref}>{strings.licence}</ExternalLink>{strings.licenceAfter}</p>
      <p>{strings.noticesWhat}</p>
      <Actions><Button isPending={show.isPending} onPress={() => void show.run()}>{strings.notices}</Button></Actions>
      <Dialog title={strings.noticesLabel} isOpen={notices !== undefined} onClose={() => setNotices(undefined)}>
        <TextField label={strings.noticesText} rows={16} isMono isReadOnly value={notices ?? ''} />
      </Dialog>
      {show.problem !== undefined && <Callout tone="danger" isAnnounced>{show.problem}</Callout>}
    </Panel>
  )
}
