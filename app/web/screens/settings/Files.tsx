import { useState } from 'react'
import type { FilesFolder, FolderList } from '../../../src/serve/api-types.js'
import { api, withQuery } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { useApi } from '../../lib/use-api.js'
import { Actions, Button, Callout, Dialog, Loaded, Panel, Select, useToast } from '../../ui/index.js'
import { useShowFolder } from './ShowFolder.js'
import { strings } from './strings.js'

export function Files() {
  const toast = useToast()
  const folder = useApi<FilesFolder>('/api/settings/folder', { on: ['settings'] })
  const [isChoosing, setChoosing] = useState(false)
  const show = useShowFolder('files', strings.showInFolder)
  const done = (): void => {
    setChoosing(false)
    toast(strings.saved, { tone: 'success' })
    folder.reload()
  }
  const reset = useAction(async () => {
    await api.delete('/api/settings/folder')
    done()
  })
  return (
    <>
      <Panel title={strings.folderTitle}>
        <p>{strings.folderWhat}</p>
        <Loaded from={folder} label={strings.loadingFolder}>
          {({ path, isDefault }) => (
            <>
              <Path path={path} />
              {isDefault && <p>{strings.folderUsual}</p>}
              <Actions>
                {show.button}
                <Button onPress={() => setChoosing(true)}>{strings.chooseFolder}</Button>
                {!isDefault && <Button isPending={reset.isPending} onPress={() => void reset.run()}>{strings.usualFolder}</Button>}
              </Actions>
            </>
          )}
        </Loaded>
        {show.problem}
        {reset.problem !== undefined && <Callout tone="danger" isAnnounced>{reset.problem}</Callout>}
        {/* Also where the folder of the settings cannot be used at all, which
            is when another is needed most. */}
        {folder.data === undefined && folder.error !== undefined && (
          <Actions>
            <Button onPress={() => setChoosing(true)}>{strings.chooseFolder}</Button>
            <Button isPending={reset.isPending} onPress={() => void reset.run()}>{strings.usualFolder}</Button>
          </Actions>
        )}
      </Panel>
      {isChoosing && <ChooseFolder onChosen={done} onClose={() => setChoosing(false)} />}
    </>
  )
}

const Path = ({ path }: { path: string }) => <p><bdi dir="auto"><code>{path}</code></bdi></p>

/** A walk through the folders of the person. The server gives each an id, and no path is typed: see src/serve/api/settings-folders.ts. */
function ChooseFolder({ onChosen, onClose }: { onChosen: () => void; onClose: () => void }) {
  const [at, setAt] = useState<string>()
  const list = useApi<FolderList>(withQuery('/api/settings/folders', { in: at }))
  // The last one stays until the next is here, as the field in it has the focus.
  const [shown, setShown] = useState<FolderList>()
  if (list.data !== undefined && list.data !== shown) setShown(list.data)
  const isStale = list.data === undefined
  const choose = useAction(async (id: string) => {
    await api.put('/api/settings/folder', { id })
    onChosen()
  })
  // After a folder that cannot be opened it is the way back to the last one that could.
  const isStuck = isStale && list.error !== undefined
  const up = isStuck ? shown?.id : shown?.parent
  return (
    <Dialog
      title={strings.chooseFolder}
      isOpen
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{strings.cancel}</Button>
          <Button isDisabled={up === undefined} onPress={() => setAt(up)}>{strings.folderUp}</Button>
          <Button variant="primary" isDisabled={isStale} isPending={choose.isPending} onPress={() => void choose.run(shown!.id)}>{strings.useFolder}</Button>
        </>
      }
    >
      <Loaded from={{ ...list, data: shown }} label={strings.loadingFolders}>
        {({ path, folders, isCut }) => (
          <>
            <p>{strings.chosenFolder}</p>
            <Path path={path} />
            {/* Not a ComboBox, however many there are: it is a way on and has no
                value, and a ComboBox keeps the name of the folder that was
                opened in its field. A letter leads to a name here as well. */}
            <Select
              label={strings.openFolder}
              placeholder={folders.length === 0 ? strings.noFolders : strings.openFolderPlaceholder}
              isDisabled={folders.length === 0}
              options={folders.map((folder) => ({ id: folder.id, label: folder.name }))}
              value={null}
              onChange={setAt}
            />
            {isCut === true && <p>{strings.foldersCut}</p>}
            <p>{strings.folderMoves}</p>
          </>
        )}
      </Loaded>
      {choose.problem !== undefined && <Callout tone="danger" isAnnounced>{choose.problem}</Callout>}
    </Dialog>
  )
}
