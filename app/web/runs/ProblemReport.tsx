import FolderOpen from 'lucide-react/icons/folder-open'
import Eye from 'lucide-react/icons/eye'
import { useEffect, useRef, useState } from 'react'
import { MAX_CONTACT_LENGTH, type JobInfo, type ReportPartText, type ReportPreview, type ReportStatus, type RevealAnswer } from '../../src/serve/api-types.js'
import { reportHolds } from '../../src/report/words.js'
import { api, ApiError } from '../lib/api.js'
import { useAction } from '../lib/use-action.js'
import { useApi } from '../lib/use-api.js'
import { Actions, Button, Callout, Dialog, Loaded, ProgressBar, Stack, Table, TextField, useToast } from '../ui/index.js'
import { sizeText, strings } from './strings.js'
import { withVisible } from './visible.js'

// How often a window asks how a sending stands. The server says so by itself,
// but not when it was that server which ended in the middle.
const ASK_AGAIN_MS = 3000
// A list that is longer than this has a field to find something in it.
const LONG_LIST = 50

export interface ProblemReportProps {
  job: JobInfo
  /** How it stands, when that is known already: then the server is not asked. */
  first?: ReportStatus
}

/**
 * Asks after a run with a problem whether to send a report to the maintainer
 * of polyglots, shows what that would be, and says what became of it. Nothing
 * at all for every other run. The server decides that, and that a report goes
 * out once: this only shows how it stands, the same in every window.
 */
export function ProblemReport({ job, first }: ProblemReportProps) {
  const path = `/api/runs/${encodeURIComponent(job.id)}/report`
  const isAsked = first === undefined && job.endedAt !== undefined && job.runIds.length > 0
  const answer = useApi<ReportStatus>(isAsked ? path : undefined, { on: ['jobs', 'settings'] })
  const { reload } = answer
  // What this window's own press has come to, which is here before the next
  // answer: the question would be back for a moment between the two.
  const [mine, setMine] = useState<ReportStatus>()
  const status = mine ?? answer.data ?? first
  const state = status?.state
  // An end that is seen to come is read out. One that was there is not.
  const [before, setBefore] = useState(state)
  if (before === undefined && state !== undefined) setBefore(state)
  const isNews = before !== undefined && before !== state

  useEffect(() => {
    if (state !== 'sending' || first !== undefined) return
    const timer = setInterval(reload, ASK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [state, first, reload])

  // Not through Loaded: that the question cannot be asked is no news for
  // somebody who is reading why their run has failed.
  if (status === undefined) return null
  // One that goes on in another window has an end still to come.
  const settle = (next: ReportStatus): void => {
    setMine(next.state === 'sending' || next.state === 'open' ? undefined : next)
    reload()
  }
  switch (status.state) {
    case 'none':
    case 'declined':
      return null
    case 'open':
    case 'sending':
      return <Question path={path} status={status} onAnswered={settle} onUnsure={reload} />
    case 'unknown':
      return <Callout tone="warn" title={strings.reportUnknown} isAnnounced={isNews}>{strings.reportUnknownWhat}</Callout>
    case 'sent':
      return (
        <Callout tone="success" title={strings.reportSent} isAnnounced={isNews}>
          <p>{strings.reportNumber(status.id)}</p>
          <Cut names={status.cut} />
        </Callout>
      )
    case 'kept':
      return <Kept path={path} status={status} isNews={isNews} />
    case 'lost':
      return (
        <Callout tone="warn" title={strings.reportNotSent} isAnnounced={isNews}>
          <p>{strings.reportWhy(status.message)}</p>
          <p>{strings.reportLost}</p>
        </Callout>
      )
  }
}

const Cut = ({ names }: { names: string[] }) => (names.length === 0 ? null : <p>{strings.reportCut(names)}</p>)

/** The server does not hold the report any more: after an hour, after many others, or since it was started again. */
const isGone = (err: unknown): boolean => err instanceof ApiError && err.status === 410

interface QuestionProps {
  path: string
  status: Extract<ReportStatus, { state: 'open' | 'sending' | 'unknown' }>
  onAnswered: (status: ReportStatus) => void
  /** The answer to a press did not come, so nobody here knows what became of it. */
  onUnsure: () => void
}

/** It stays while the report goes out, or what its buttons have begun would be lost with it. */
function Question({ path, status, onAnswered, onUnsure }: QuestionProps) {
  const toast = useToast()
  const [typed, setTyped] = useState<string>()
  // Empty until the person fills it: a name that stood there already would go
  // out with whoever does not look at the field.
  const contact = typed ?? ''
  const open = status.state === 'open' ? status : undefined
  const isTooLong = contact.length > MAX_CONTACT_LENGTH
  // The report that the server holds for this window, and the line it has.
  const held = useRef<{ contact: string; report: ReportPreview }>(undefined)
  const [shown, setShown] = useState<ReportPreview>()
  // Whether a report was looked at, and that one is gone: then none may go out
  // before the next was looked at too.
  const hasLooked = useRef(false)
  const [gone, setGone] = useState<'read' | 'unread'>()

  const prepare = async (): Promise<ReportPreview> => {
    const report = await api.post<ReportPreview>(`${path}/preview`, { contact, ...(held.current === undefined ? {} : { from: held.current.report.id }) })
    held.current = { contact, report }
    return report
  }
  const see = useAction(async () => {
    try {
      setShown(await prepare())
    } catch (err) {
      if (!isGone(err)) throw err
      // It is about to be read, so another is as good.
      held.current = undefined
      setShown(await prepare())
    }
    hasLooked.current = true
    setGone(undefined)
  })
  const send = useAction(async () => {
    setGone(undefined)
    try {
      // The one that was looked at, unless the line has changed since.
      const { id } = held.current?.contact === contact ? held.current.report : await prepare()
      const next = await api.post<ReportStatus>(`${path}/send`, { preview: id })
      if (next.state === 'none' || next.state === 'declined') toast(strings.reportAnsweredElsewhere, { tone: 'warn' })
      onAnswered(next)
    } catch (err) {
      if (isGone(err)) {
        held.current = undefined
        setShown(undefined)
        setGone(hasLooked.current ? 'read' : 'unread')
      }
      onUnsure()
      throw err
    }
  })
  const decline = useAction(async () => {
    const next = await api.post<ReportStatus>(`${path}/decline`)
    if (next.state === 'declined') toast(strings.reportDeclined)
    onAnswered(next)
  })
  const isBusy = send.isPending || decline.isPending

  if (status.state === 'sending') return <Callout><ProgressBar label={strings.sendingReport} /></Callout>
  return (
    <>
      <Callout title={strings.reportTitle}>
        <Stack>
          <p>{strings.reportWhat}</p>
          <p>{reportHolds({ files: (open?.files ?? 1) > 1, debug: open?.isDebug === true })}</p>
          <TextField label={strings.contact} description={strings.contactWhat} value={contact} onChange={setTyped} {...(isTooLong ? { error: strings.contactTooLong(MAX_CONTACT_LENGTH) } : {})} />
          {open?.name !== undefined && open.name !== contact && <Actions><Button variant="quiet" onPress={() => setTyped(open.name)}>{strings.useName}</Button></Actions>}
          <Actions>
            <Button isPending={send.isPending} isDisabled={isTooLong || gone === 'read' || decline.isPending || see.isPending} onPress={() => void send.run()}>{strings.sendReport}</Button>
            <Button icon={Eye} isPending={see.isPending} isDisabled={isTooLong || isBusy} onPress={() => void see.run()}>{strings.seeReport}</Button>
            <Button variant="quiet" isPending={decline.isPending} isDisabled={send.isPending} onPress={() => void decline.run()}>{strings.declineReport}</Button>
          </Actions>
          <p>{strings.reportOff} <a href="/settings?tab=app">{strings.reportOffWhere}</a>.</p>
        </Stack>
      </Callout>
      {[send, see, decline].map(({ problem }, i) => problem !== undefined && <Callout key={i} tone="danger" isAnnounced>{problem}</Callout>)}
      {gone !== undefined && <Callout tone="warn" isAnnounced>{gone === 'read' ? strings.reportGoneRead : strings.reportGoneUnread}</Callout>}
      {shown !== undefined && <Preview path={path} report={shown} onClose={() => setShown(undefined)} />}
    </>
  )
}

/** All of the report as the server holds it, a part at a time: one can have megabytes. */
function Preview({ path, report, onClose }: { path: string; report: ReportPreview; onClose: () => void }) {
  const [part, setPart] = useState<number>()
  const [wanted, setWanted] = useState('')
  const answer = useApi<ReportPartText>(part === undefined ? undefined : `${path}/preview/${encodeURIComponent(report.id)}/${part}`)
  const rows = report.parts.map(({ name, bytes }, i) => ({ id: String(i), name, bytes, index: i })).filter(({ name }) => name.toLowerCase().includes(wanted.trim().toLowerCase()))
  const close = <Button onPress={onClose}>{strings.closeReport}</Button>
  if (part !== undefined) {
    return (
      <Dialog title={strings.reportPreview} isOpen onClose={onClose} actions={<><Button onPress={() => setPart(undefined)}>{strings.backToParts}</Button>{close}</>}>
        <Loaded from={answer} label={strings.loadingPart}>
          {/* Logs, and what an agent or a catalogue says in them: text in a field, and nothing else. */}
          {({ name, text }) => <TextField label={withVisible(name)} rows={16} isMono isReadOnly value={text === '' ? strings.emptyPart : withVisible(text)} />}
        </Loaded>
      </Dialog>
    )
  }
  return (
    <Dialog title={strings.reportPreview} isOpen onClose={onClose} actions={close}>
      <p>{strings.reportSize(report.bytes, report.limit)}</p>
      <Cut names={report.cut} />
      {report.parts.length > LONG_LIST && <TextField label={strings.findPart} type="search" value={wanted} onChange={setWanted} />}
      <Table
        label={strings.reportParts}
        rows={rows}
        empty={strings.noSuchPart}
        columns={[
          { id: 'name', label: strings.partName, render: ({ name }) => withVisible(name) },
          { id: 'size', label: strings.partSize, render: ({ name, bytes }) => (!report.cut.includes(name) ? sizeText(bytes) : bytes === 0 ? strings.leftOut : strings.shortened(sizeText(bytes))) },
          { id: 'read', label: strings.partRead, render: ({ name, index }) => <Button variant="quiet" icon={Eye} isIconOnly onPress={() => setPart(index)}>{strings.readPart(name)}</Button> },
        ]}
      />
    </Dialog>
  )
}

function Kept({ path, status, isNews }: { path: string; status: Extract<ReportStatus, { state: 'kept' }>; isNews: boolean }) {
  const toast = useToast()
  const reveal = useAction(async () => {
    if (!(await api.post<RevealAnswer>(`${path}/reveal`)).opened) toast(strings.notRevealed, { tone: 'warn' })
  })
  return (
    <>
      <Callout tone="warn" title={strings.reportNotSent} isAnnounced={isNews} action={<Button icon={FolderOpen} isPending={reveal.isPending} onPress={() => void reveal.run()}>{strings.reveal}</Button>}>
        <p>{strings.reportWhy(status.message)}</p>
        <p>{strings.reportKept} <code>{status.file}</code></p>
        <p>{strings.reportKeptFor}</p>
        <Cut names={status.cut} />
      </Callout>
      {reveal.problem !== undefined && <Callout tone="danger" isAnnounced>{reveal.problem}</Callout>}
    </>
  )
}
