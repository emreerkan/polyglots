import RotateCcw from 'lucide-react/icons/rotate-ccw'
import type { ReactNode } from 'react'
import type { JobInfo } from '../../../src/serve/api-types.js'
import type { ReviewSummary } from '../../../src/progress/events.js'
import type { ReviewProgressState } from '../../../src/progress/review.js'
import { withQuery } from '../../lib/api.js'
import { inWindow, Reply, RunFiles, useStartRun } from '../../runs/index.js'
import { Button, Callout, Panel, StatGrid, StatTile } from '../../ui/index.js'
import { Counts } from './Counts.js'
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
  const { start, isStarting, problem } = useStartRun()
  const file = job.files?.[0]
  // A stop that came while the last batch ran left nothing undone.
  const isWhole = summary !== undefined && summary.pending === 0 && (job.state === 'done' || job.state === 'stopped')
  const againButton = file && (
    <Button
      variant={isWhole ? 'secondary' : 'primary'}
      icon={RotateCcw}
      isPending={isStarting}
      // With the AI: a review by the rules alone has no batches, so it is never
      // stopped between two, and leaves nothing that could not be reviewed.
      onPress={() => void start({ kind: 'review', fileId: file.id, noAi: false, fresh: false })}
    >
      {strings.again}
    </Button>
  )
  return (
    <>
      <Ending job={job} state={state} errors={errors} isNews={isNews} isWhole={isWhole} againButton={againButton} />
      {summary !== undefined && summary.unreviewed > 0 && (
        <Callout tone="warn" {...(isWhole ? { action: againButton } : {})}>
          <p>{strings.unreviewed(summary.unreviewed)}</p>
          {isWhole && file === undefined && <p>{strings.gone(job.title)}</p>}
        </Callout>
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

function Ending({ job, state, errors: said, isNews, isWhole, againButton }: EndingProps) {
  const { summary } = state
  const errors = summary?.failed === undefined ? said : [inWindow(summary.failed), ...said]
  const file = job.files?.[0]
  if (isWhole) {
    return <Callout tone="success" title={strings.finished} isAnnounced={isNews}>{summary?.problemsFile === undefined ? strings.nothingFlagged : strings.inFile}</Callout>
  }
  if (job.state === 'failed' || job.state === 'lost') {
    // To the choices and not to a start at once: something has to be another
    // way this time, and nothing says whether this one was by the rules only.
    const tryAgain = file && <Button variant="primary" href={withQuery('/review', { file: file.id })}>{strings.tryAgain}</Button>
    const gone = <p>{strings.gone(job.title)}</p>
    if (job.state === 'lost') {
      return (
        <Callout tone="warn" title={strings.lost} action={tryAgain} isAnnounced={isNews}>
          <p>{strings.lostWhy}</p>
          {file ? <p>{strings.lostNext}</p> : gone}
        </Callout>
      )
    }
    return (
      <Callout tone="danger" title={strings.failed} action={tryAgain} isAnnounced={isNews}>
        {errors.length === 0 ? <p>{strings.noReason}</p> : errors.map((error, i) => <p key={i}>{error}</p>)}
        {summary !== undefined && summary.pending > 0 && <p>{strings.pending(summary.pending)}</p>}
        {state.started && <p>{strings.kept}</p>}
        {file ? <p>{errors.length === 0 ? strings.tryOnceMore : strings.putRight}</p> : gone}
      </Callout>
    )
  }
  // One that had to be ended by force left no summary. It was the person who
  // stopped it all the same.
  return (
    <Callout tone="warn" title={strings.stopped} action={againButton} isAnnounced={isNews}>
      {summary !== undefined && <p>{strings.pending(summary.pending)}</p>}
      <p>{strings.kept}</p>
      <p>{file ? strings.goesOn : strings.gone(job.title)}</p>
    </Callout>
  )
}

/** The numbers, as the terminal app counts them, and the file. */
function Summary({ job, summary, isWhole }: { job: JobInfo; summary: ReviewSummary; isWhole: boolean }) {
  const { approvable, repaired, written, skipped, needsReview, byRule, skippedRules = [], problemsFile } = summary
  const found = Object.entries(byRule).sort(([, a], [, b]) => b - a)
  return (
    <Panel title={strings.result}>
      <StatGrid>
        <StatTile value={approvable} label={strings.canBeApproved} />
        <StatTile value={repaired} label={strings.repaired} />
        <StatTile value={written - repaired} label={strings.needYou} />
        {skipped > 0 && <StatTile value={skipped} label={strings.notTranslated} />}
      </StatGrid>
      {found.length > 0 && <p>{strings.found(found)}</p>}
      {needsReview > 0 && <p>{strings.guesses(needsReview)}</p>}
      {skippedRules.map((rule, i) => <p key={i}>{strings.skippedRule(rule)}</p>)}
      {problemsFile !== undefined && <RunFiles job={job} isMain={isWhole} />}
      <p><a href="/review">{strings.another}</a></p>
    </Panel>
  )
}
