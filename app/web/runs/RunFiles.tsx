import Download from 'lucide-react/icons/download'
import FolderOpen from 'lucide-react/icons/folder-open'
import { useState } from 'react'
import type { FileInfo, JobInfo, RevealAnswer } from '../../src/serve/api-types.js'
import { api, type ApiError } from '../lib/api.js'
import { saveFile } from '../lib/save-file.js'
import { useApi } from '../lib/use-api.js'
import { Actions, Button, Callout, Loaded, timeText, useToast } from '../ui/index.js'
import { strings } from './strings.js'

export interface RunFilesProps {
  job: JobInfo
  /** To take the file is what the screen is for now. Only for a run with one file. */
  isMain?: boolean
}

/** The files that a run wrote, to download or to show in their folder. For a run that has ended with a result. */
export function RunFiles({ job, isMain = false }: RunFilesProps) {
  const files = useApi<FileInfo[]>(`/api/runs/${encodeURIComponent(job.id)}/files`, { on: ['jobs'] })
  return (
    <Loaded from={files} label={strings.looking}>
      {(all) => (all.length === 0 ? <p>{strings.gone}</p> : all.map((file) => <RunFile key={file.id} job={job} file={file} isMain={isMain} onTaken={files.reload} />))}
    </Loaded>
  )
}

/**
 * Whether somebody else has written to the file since. Every review of a
 * catalogue writes to the same file, a translate writes into the catalogue
 * itself, and an earlier run would pass their work off as its own. A run is
 * done with its file before it says that it ends.
 */
const isChangedSince = (job: JobInfo, file: FileInfo): boolean =>
  // The disk has parts of a millisecond, which the end was written without.
  job.endedAt !== undefined && Math.floor(file.modifiedAt) > job.endedAt

/** onTaken: the page knows the file from a while ago, and nothing tells it when a run writes to it. */
function RunFile({ job, file, isMain, onTaken }: { job: JobInfo; file: FileInfo; isMain: boolean; onTaken: () => void }) {
  const toast = useToast()
  // Each on its own: with one place for both, the second button that is pressed
  // would set the first free while its download still goes.
  const [busy, setBusy] = useState({ download: false, reveal: false })
  const path = `/api/files/${encodeURIComponent(file.id)}`

  async function take(how: keyof typeof busy): Promise<void> {
    setBusy((now) => ({ ...now, [how]: true }))
    try {
      if (how === 'download') saveFile(file.name, await api.blob(path))
      else if (!(await api.post<RevealAnswer>(`${path}/reveal`)).opened) toast(strings.notRevealed, { tone: 'warn' })
    } catch (err) {
      toast((err as ApiError).message, { tone: 'danger' })
    }
    setBusy((now) => ({ ...now, [how]: false }))
    onTaken()
  }

  return (
    <>
      <p><bdi dir="auto"><code>{file.name}</code></bdi></p>
      {isChangedSince(job, file) && <Callout tone="warn">{strings.changed(timeText(file.modifiedAt))}</Callout>}
      <Actions>
        <Button variant={isMain ? 'primary' : 'secondary'} icon={Download} isPending={busy.download} onPress={() => void take('download')}>{strings.download}</Button>
        <Button icon={FolderOpen} isPending={busy.reveal} onPress={() => void take('reveal')}>{strings.reveal}</Button>
      </Actions>
    </>
  )
}
