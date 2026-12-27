import Download from 'lucide-react/icons/download'
import FolderOpen from 'lucide-react/icons/folder-open'
import RotateCcw from 'lucide-react/icons/rotate-ccw'
import { useState, type ReactNode } from 'react'
import type { FileInfo, JobInfo, RevealAnswer, ReviewRequest } from '../../../src/serve/api-types.js'
import type { ReviewSummary } from '../../../src/progress/events.js'
import type { ReviewProgressState } from '../../../src/progress/review.js'
import { useRouter } from '../../app/router.js'
import { api, withQuery, type ApiError } from '../../lib/api.js'
import { saveFile } from '../../lib/save-file.js'
import { useApi } from '../../lib/use-api.js'
import { Actions, Button, Callout, Loaded, numberText, Panel, StatGrid, StatTile, useToast } from '../../ui/index.js'
import { Counts } from './Counts.js'
import { Reply } from './Reply.js'
import { strings } from './strings.js'

interface ResultProps {
  job: JobInfo
  state: ReviewProgressState
  /** What the run said went wrong. */
  errors: string[]
  /** It has ended while the page showed it. */
  isNews: boolean
}

/** A review that is over: how it ended, what came of it, and what to do next. */
export function Result({ job, state, errors, isNews }: ResultProps) {
  const { summary } = state
  const { again, isStarting, problem } = useReviewAgain(job.title)
  // A stop that came while the last batch ran left nothing undone.
  const isWhole = summary !== undefined && summary.pending === 0 && (job.state === 'done' || job.state === 'stopped')
  const againButton = (
    <Button variant={isWhole ? 'secondary' : 'primary'} icon={RotateCcw} isPending={isStarting} onPress={again}>{strings.again}</Button>
  )
  return (
    <>
      <Ending job={job} state={state} errors={errors} isNews={isNews} isWhole={isWhole} againButton={againButton} />
      {summary !== undefined && summary.unreviewed > 0 && (
        <Callout tone="warn" {...(isWhole ? { action: againButton } : {})}>{strings.unreviewed(summary.unreviewed)}</Callout>
      )}
      {problem !== undefined && <Callout tone="danger" isAnnounced>{problem}</Callout>}
      {summary === undefined ? (
        state.started && <Panel title={strings.soFar}><Counts state={state} /></Panel>
      ) : (
        <>
          <Summary job={job} summary={summary} isWhole={isWhole} />
          <Reply id={job.id} isWhole={summary.pending === 0} />
        </>
      )}
    </>
  )
}

interface EndingProps extends ResultProps {
  isWhole: boolean
  againButton: ReactNode
}

function Ending({ job, state, errors, isNews, isWhole, againButton }: EndingProps) {
  const { summary, intent } = state
  if (isWhole) {
    return <Callout tone="success" title={strings.finished} isAnnounced={isNews}>{summary?.problemsFile === undefined ? strings.nothingFlagged : strings.inFile}</Callout>
  }
  if (job.state === 'failed' || job.state === 'lost') {
    // To the choices and not to a start at once: something has to be another
    // way this time, and nothing says whether this one was by the rules only.
    const tryAgain = <Button variant="primary" href={withQuery('/review', { file: job.title })}>{strings.tryAgain}</Button>
    if (job.state === 'lost') return <Callout tone="warn" title={strings.lost} action={tryAgain} isAnnounced={isNews}>{strings.lostWhy}</Callout>
    return (
      <Callout tone="danger" title={strings.failed} action={tryAgain} isAnnounced={isNews}>
        {errors.length === 0 ? <p>{strings.noReason}</p> : errors.map((error, i) => <p key={i}>{error}</p>)}
        <p>{strings.afterFailure(state.started)}</p>
      </Callout>
    )
  }
  // One that had to be ended by force left no summary. It was the person who
  // stopped it all the same.
  const gaveUp = summary !== undefined && intent !== 'stop'
  return (
    <Callout tone="warn" title={gaveUp ? strings.gaveUp : strings.stopped} action={againButton} isAnnounced={isNews}>
      {gaveUp && <p>{strings.gaveUpWhy}</p>}
      {summary !== undefined && <p>{strings.pending(summary.pending)}</p>}
      <p>{strings.goesOn}</p>
    </Callout>
  )
}

/** Starts another review of the file. What was judged before is kept, so it goes on from there. */
function useReviewAgain(name: string) {
  const { navigate } = useRouter()
  const [isStarting, setStarting] = useState(false)
  const [problem, setProblem] = useState<string>()

  async function start(): Promise<void> {
    setStarting(true)
    setProblem(undefined)
    try {
      // A run does not say the id of its file, and an id is lost with the
      // server that gave it. The name is the file's own in the folder.
      const files = await api.get<FileInfo[]>('/api/files')
      const file = files.find((one) => one.name === name)
      if (file === undefined) {
        setProblem(strings.gone(name))
      } else {
        // With the AI: a review by the rules alone has no batches, so it is
        // never stopped between two.
        const { id } = await api.post<JobInfo>('/api/runs', { kind: 'review', fileId: file.id, noAi: false, fresh: false } satisfies ReviewRequest)
        navigate(`/review/${id}`)
        return
      }
    } catch (err) {
      setProblem((err as ApiError).message)
    }
    setStarting(false)
  }
  return { again: () => void start(), isStarting, problem }
}

/** The numbers, as the terminal app counts them, and the file. */
function Summary({ job, summary, isWhole }: { job: JobInfo; summary: ReviewSummary; isWhole: boolean }) {
  const { approvable, repaired, written, skipped, needsReview, byRule, skippedRules = [], problemsFile } = summary
  const found = Object.entries(byRule).sort(([, a], [, b]) => b - a).map(([rule, n]) => `${rule} ${numberText(n)}`)
  return (
    <Panel title={strings.result}>
      <StatGrid>
        <StatTile value={approvable} label={strings.canBeApproved} />
        <StatTile value={repaired} label={strings.repaired} />
        <StatTile value={written - repaired} label={strings.needYou} />
        {skipped > 0 && <StatTile value={skipped} label={strings.notTranslated} />}
      </StatGrid>
      {found.length > 0 && <p>{strings.found(found.join(' · '))}</p>}
      {needsReview > 0 && <p>{strings.guesses(needsReview)}</p>}
      {skippedRules.map((rule, i) => <p key={i}>{strings.skippedRule(rule)}</p>)}
      {problemsFile !== undefined && <ResultFile id={job.id} isMain={isWhole} />}
      <p><a href="/review">{strings.another}</a></p>
    </Panel>
  )
}

function ResultFile({ id, isMain }: { id: string; isMain: boolean }) {
  const files = useApi<FileInfo[]>(`/api/runs/${encodeURIComponent(id)}/files`)
  const toast = useToast()
  const [isSaving, setSaving] = useState(false)
  const say = (err: unknown): void => toast((err as ApiError).message, { tone: 'danger' })

  async function download({ id: fileId, name }: FileInfo): Promise<void> {
    setSaving(true)
    try {
      saveFile(name, await api.blob(`/api/files/${encodeURIComponent(fileId)}`))
    } catch (err) {
      say(err)
    }
    setSaving(false)
  }

  async function reveal({ id: fileId }: FileInfo): Promise<void> {
    try {
      const { opened } = await api.post<RevealAnswer>(`/api/files/${encodeURIComponent(fileId)}/reveal`)
      if (!opened) toast(strings.notRevealed, { tone: 'warn' })
    } catch (err) {
      say(err)
    }
  }

  return (
    <Loaded from={files} label={strings.loadingResult}>
      {([file]) =>
        file === undefined ? (
          <p>{strings.fileGone}</p>
        ) : (
          <>
            <p><bdi dir="auto"><code>{file.name}</code></bdi></p>
            <Actions>
              <Button variant={isMain ? 'primary' : 'secondary'} icon={Download} isPending={isSaving} onPress={() => void download(file)}>{strings.download}</Button>
              <Button icon={FolderOpen} onPress={() => void reveal(file)}>{strings.reveal}</Button>
            </Actions>
          </>
        )
      }
    </Loaded>
  )
}
