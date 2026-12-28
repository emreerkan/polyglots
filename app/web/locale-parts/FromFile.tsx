import { MAX_UPLOAD_BYTES, type FileInfo } from '../../src/serve/api-types.js'
import { api } from '../lib/api.js'
import { useAction } from '../lib/use-action.js'
import { FileDrop, ProgressBar } from '../ui/index.js'
import { Refused, Stop } from './pieces.js'
import { strings } from './strings.js'

export interface FromFileProps {
  kind: 'glossary' | 'memory'
  what: string
  drop: string
  accept: readonly string[]
  onStarted: () => void
  /** The one that was given goes on. */
  isReading: boolean
  /** Something else is written into the same database, which the server refuses a file beside. */
  isBusy: boolean
}

/** A file of the person's own: it is copied to the folder for the files, and read there. */
export function FromFile({ kind, what, drop, accept, onStarted, isReading, isBusy }: FromFileProps) {
  const add = useAction(async (chosen: File) => {
    const { id } = await api.upload<FileInfo>('/api/files', chosen, { query: { name: chosen.name, for: 'setup' } })
    await api.post(`/api/setup/${kind}`, { from: 'file', fileId: id })
    onStarted()
  })
  if (isReading) return <><ProgressBar label={strings.readingFile} /><Stop work={kind} /></>
  return (
    <>
      <p>{what}</p>
      <FileDrop
        label={drop}
        note={isBusy ? strings.busy : strings.copied}
        buttonLabel={strings.chooseFile}
        accept={accept}
        maxBytes={MAX_UPLOAD_BYTES}
        onFile={(file) => void add.run(file)}
        isDisabled={isBusy || add.isPending}
      />
      {add.isPending && <ProgressBar label={strings.adding} />}
      <Refused why={add.problem} />
    </>
  )
}
