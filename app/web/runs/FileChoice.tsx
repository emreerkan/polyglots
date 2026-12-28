import { useEffect, useRef, useState } from 'react'
import { MAX_UPLOAD_BYTES, type FileCheck, type FileInfo } from '../../src/serve/api-types.js'
import { useRouter } from '../app/router.js'
import { api } from '../lib/api.js'
import { useAction, type Action } from '../lib/use-action.js'
import { useApi, type Loaded as LoadedApi } from '../lib/use-api.js'
import { Callout, ComboBox, FileDrop, FileRow, Loaded, ProgressBar, timeText, type FileRowProps } from '../ui/index.js'
import { strings } from './strings.js'

const ASK_AGAIN_MS = 500

/** What useFileChoice gives, for the two components below and the button that starts. */
export interface FileChoice {
  /** The file to work on, once there is one that can be. */
  file: FileInfo | undefined
  /** The same, for the button that starts: without one it has the field say that one is to be chosen. */
  take: () => FileInfo | undefined
  /** Nothing can be started: a file is on its way to the server, or the chosen one cannot be read. For the button's `isDisabled`. */
  isBlocked: boolean
  /** The person has chosen one here, and it can be read and has strings, so the start comes next: for the button's `isPulsing`. */
  isNext: boolean
  /** The person has chosen it here, and it is not that of the address. */
  isPicked: boolean
  /** It was sent, by a button that is of no use any more: with `isNext`, for `takesFocus`. */
  isSent: boolean
  check: LoadedApi<FileCheck>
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

  // On jobs, as a translate writes into the file that it was given.
  const check = useApi<FileCheck>(file === undefined ? undefined : `/api/files/${encodeURIComponent(file.id)}/strings`, { on: ['jobs'] })

  const { data: found, reload: checkAgain } = check
  const isChecking = found?.state === 'checking'
  useEffect(() => {
    if (!isChecking) return
    const timer = setInterval(checkAgain, ASK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [isChecking, checkAgain])
  // A file is mended in another program, and nobody tells the server of it.
  useEffect(() => {
    window.addEventListener('focus', checkAgain)
    return () => window.removeEventListener('focus', checkAgain)
  }, [checkAgain])
  const isUnreadable = found?.state === 'unreadable'

  return {
    file,
    isNext: picked !== null && !add.isPending && found?.state === 'ready' && found.strings > 0,
    isPicked: picked !== null,
    isSent: file !== undefined && added?.file.id === file.id,
    check,
    take: () => {
      if (file === undefined) setMissing(true)
      return isUnreadable ? undefined : file
    },
    isBlocked: add.isPending || isUnreadable,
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

/** What the row of the file says of it. */
function look(found: FileCheck | undefined): Omit<FileRowProps, 'name'> {
  if (found === undefined) return {}
  switch (found.state) {
    case 'checking': return { state: strings.checking, isWorking: true }
    case 'held': return { state: strings.held, isWarning: true }
    // The start stays possible: it is the check that failed, and the run will say.
    case 'unchecked': return { state: strings.unchecked, isWarning: true }
    case 'unreadable': return { state: strings.unreadable, reason: found.reason, isWarning: true }
    case 'ready': return found.strings === 0 ? { state: strings.noStrings, isWarning: true } : { state: strings.ready, detail: strings.strings(found.strings) }
  }
}

/** The files of the working folder, to choose one, and the one that is chosen. folder: where that is, when it is known. */
export function FileField({ choice: { files, offered, file, pick, error, check, isPicked }, folder }: { choice: FileChoice; folder: string | undefined }) {
  return (
    <Loaded from={files} label={strings.loadingFiles}>
      {() => (
        <>
          <ComboBox
            label={strings.file}
            description={offered.length === 0 ? strings.noFiles : strings.fileWhere(folder)}
            placeholder={strings.filePlaceholder}
            options={offered.map(({ id, name, modifiedAt }) => ({ id, label: name, description: timeText(modifiedAt) }))}
            value={file?.id ?? null}
            onChange={pick}
            error={error}
          />
          {file !== undefined && (check.error === undefined ? (
            <FileRow key={file.id} name={file.name} {...look(check.data)} isAnnounced={isPicked || check.data?.state !== 'ready'} />
          ) : (
            <Callout tone="danger" isAnnounced>{check.error.message}</Callout>
          ))}
        </>
      )}
    </Loaded>
  )
}
