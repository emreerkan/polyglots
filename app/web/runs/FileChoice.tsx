import { useEffect, useRef, useState } from 'react'
import { MAX_UPLOAD_BYTES, type FileInfo } from '../../src/serve/api-types.js'
import { useRouter } from '../app/router.js'
import { api } from '../lib/api.js'
import { useAction, type Action } from '../lib/use-action.js'
import { useApi, type Loaded as LoadedApi } from '../lib/use-api.js'
import { Callout, ComboBox, FileDrop, Loaded, ProgressBar, timeText } from '../ui/index.js'
import { strings } from './strings.js'

/** What useFileChoice gives, for the two components below and the button that starts. */
export interface FileChoice {
  /** The file to work on, once there is one that can be. */
  file: FileInfo | undefined
  /** The same, for the button that starts: without one it has the field say that one is to be chosen. */
  take: () => FileInfo | undefined
  /** A file is on its way to the server. */
  isAdding: boolean
  /** Looks into the folder again: after a refusal, which is mostly about the file. */
  reload: () => void
  files: LoadedApi<FileInfo[]>
  offered: FileInfo[]
  add: Action<[File]>
  adding: string
  pick: (id: string | null) => void
  error: string | undefined
}

/**
 * The file that a run works on: one that is sent, one of the working folder,
 * or the one that `?file=<id>` in the address names. What a review wrote is
 * not offered: the entries in it have been through one already.
 */
export function useFileChoice(): FileChoice {
  // On jobs too: a run writes its result into the same folder.
  const files = useApi<FileInfo[]>('/api/files', { on: ['jobs', 'settings'] })
  const { query } = useRouter()
  // The name of the file that is sent.
  const [adding, setAdding] = useState('')
  // Beside the list that was there when it was sent. The next list has the last
  // word: when that one lacks the file, somebody has removed it since.
  const [added, setAdded] = useState<{ file: FileInfo; list: FileInfo[] | undefined }>()
  const latestList = useRef(files.data)
  useEffect(() => {
    latestList.current = files.data
  })
  const [picked, setPicked] = useState<string | null>(null)
  const [isMissing, setMissing] = useState(false)

  const listed = files.data ?? []
  const known = added !== undefined && added.list === files.data && !listed.some((f) => f.id === added.file.id) ? [added.file, ...listed] : listed
  const wanted = query.get('file')
  const id = picked ?? wanted
  const asked = known.find((f) => f.id === id)
  const file = asked?.isReviewOutput === true ? undefined : asked
  // An id is good for one start of the server, so an old link says this too.
  const isLinkGone = picked === null && wanted !== null && files.data !== undefined && asked === undefined

  const add = useAction(async (chosen: File) => {
    setAdding(chosen.name)
    const saved = await api.upload<FileInfo>('/api/files', chosen, { query: { name: chosen.name } })
    setAdded({ file: saved, list: latestList.current })
    setPicked(saved.id)
    setMissing(false)
    files.reload()
  })

  return {
    file,
    take: () => {
      if (file === undefined) setMissing(true)
      return file
    },
    isAdding: add.isPending,
    reload: files.reload,
    files,
    offered: known.filter((f) => f.isReviewOutput !== true),
    add,
    adding,
    pick: (id) => {
      setPicked(id)
      setMissing(false)
    },
    error: asked?.isReviewOutput === true ? strings.isReviewOutput(asked.name) : isMissing ? strings.chooseFirst : isLinkGone ? strings.linkGone : undefined,
  }
}

/** The place to drop a .po file, which sends it. Not inside a Form. */
export function FileUpload({ choice: { add, adding } }: { choice: FileChoice }) {
  return (
    <>
      <FileDrop
        label={strings.drop}
        note={strings.dropNote}
        buttonLabel={strings.choose}
        accept={['.po']}
        maxBytes={MAX_UPLOAD_BYTES}
        onFile={(chosen) => void add.run(chosen)}
        isDisabled={add.isPending}
      />
      {add.isPending && <ProgressBar label={strings.adding(adding)} />}
      {add.problem !== undefined && <Callout tone="danger" isAnnounced>{add.problem}</Callout>}
    </>
  )
}

/** The files of the working folder, to choose one. folder: where that is, when it is known. */
export function FileField({ choice: { files, offered, file, pick, error }, folder }: { choice: FileChoice; folder: string | undefined }) {
  return (
    <Loaded from={files} label={strings.loadingFiles}>
      {() => (
        <ComboBox
          label={strings.file}
          description={offered.length === 0 ? strings.noFiles : strings.fileWhere(folder)}
          placeholder={strings.filePlaceholder}
          options={offered.map(({ id, name, modifiedAt }) => ({ id, label: name, description: timeText(modifiedAt) }))}
          value={file?.id ?? null}
          onChange={pick}
          error={error}
        />
      )}
    </Loaded>
  )
}
