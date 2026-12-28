import { MAX_UPLOAD_BYTES, type FileInfo } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { FileDrop, Panel, ProgressBar } from '../../ui/index.js'
import { Refused } from './Step.js'
import { strings } from './strings.js'

export interface FromFileProps {
  title: string
  what: string
  drop: string
  accept: readonly string[]
  /** The route that reads the file once it is in the folder. */
  route: string
  onStarted: () => void
  isDisabled: boolean
}

/** A file of the person's own: it is copied to the folder for the files, and read there. */
export function FromFile({ title, what, drop, accept, route, onStarted, isDisabled }: FromFileProps) {
  const add = useAction(async (chosen: File) => {
    const { id } = await api.upload<FileInfo>('/api/files', chosen, { query: { name: chosen.name, for: 'setup' } })
    await api.post(route, { from: 'file', fileId: id })
    onStarted()
  })
  return (
    <Panel title={title}>
      <p>{what}</p>
      <FileDrop
        label={drop}
        note={strings.copied}
        buttonLabel={strings.chooseFile}
        accept={accept}
        maxBytes={MAX_UPLOAD_BYTES}
        onFile={(file) => void add.run(file)}
        isDisabled={isDisabled || add.isPending}
      />
      {add.isPending && <ProgressBar label={strings.adding} />}
      <Refused why={add.problem} />
    </Panel>
  )
}
