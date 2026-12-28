import RotateCcw from 'lucide-react/icons/rotate-ccw'
import type { JobInfo, RepliesAnswer } from '../../../src/serve/api-types.js'
import type { FetchProgressState } from '../../../src/progress/fetch.js'
import { useApi } from '../../lib/use-api.js'
import { inWindow, Reply, RunFiles } from '../../runs/index.js'
import { Button, Callout, Loaded, Panel } from '../../ui/index.js'
import { listAddress } from './list-address.js'
import { strings as runStrings } from '../../runs/strings.js'
import { strings } from './strings.js'

interface EndingProps {
  job: JobInfo
  state: FetchProgressState
  /** The person has told the run to stop. */
  isStopped: boolean
  /** What the run said went wrong. */
  errors: string[]
  /** It has ended while the page showed it. */
  isNews: boolean
}

/** How a fetch ended, and the way on. */
export function Ending({ job, state: { projects, get }, isStopped, errors, isNews }: EndingProps) {
  const again = projects.length > 0 && (
    <Button icon={RotateCcw} variant={job.state === 'done' ? 'secondary' : 'primary'} href={listAddress(projects.map(({ input }) => input), get)}>
      {job.state === 'done' ? strings.sameAgain : strings.again}
    </Button>
  )
  const failed = projects.filter(({ state }) => state === 'failed' || state === 'unreachable').length
  const done = projects.filter(({ state }) => state === 'done').length
  if (job.state === 'done') {
    if (projects.length > 0 && projects.every(({ state }) => state === 'not-found')) {
      return <Callout tone="warn" title={strings.noneThere} action={again} isAnnounced={isNews}>{strings.noneThereWhat}</Callout>
    }
    if (done === 0) return <Callout tone="accent" title={strings.nothingToDo} action={again} isAnnounced={isNews}>{strings.nothingToDoWhat}</Callout>
    return <Callout tone="success" title={strings.finished} action={again} isAnnounced={isNews}>{get === 'waiting' ? strings.repliesBelow : strings.filesBelow}</Callout>
  }
  if (job.state === 'failed') {
    const isRefused = projects.some(({ state }) => state === 'refused')
    // The run has done all it could, and the table has each reason.
    if (failed > 0 && !isRefused && errors.length === 0) {
      return <Callout tone="danger" title={strings.someFailed(failed)} action={again} isAnnounced={isNews}>{done > 0 ? strings.someFailedWhat : strings.noneDone}</Callout>
    }
    return (
      <Callout tone="danger" title={strings.failed} action={again} isAnnounced={isNews}>
        {errors.length === 0 ? <p>{strings.noReason}</p> : errors.map((error, i) => <p key={i}>{error}</p>)}
        {done > 0 && <p>{strings.kept}</p>}
        {errors.length > 0 && projects.length > 0 && <p>{strings.putRight}</p>}
      </Callout>
    )
  }
  if (job.state === 'lost') {
    return <Callout tone="warn" title={strings.lost} action={again} isAnnounced={isNews}><p>{strings.lostWhy}</p><p>{strings.kept}</p></Callout>
  }
  // Nobody stopped it: the engine that writes the drafts has a limit, and says so.
  const limits = [...new Set(projects.flatMap(({ translate }) => (translate?.summary?.stopped === undefined ? [] : [inWindow(translate.summary.stopped)])))]
  return (
    <Callout tone="warn" title={isStopped ? strings.stopped : strings.gaveUp} action={again} isAnnounced={isNews}>
      {!isStopped && limits.map((limit) => <p key={limit}>{limit}</p>)}
      <p>{strings.kept}</p>
    </Callout>
  )
}

/** What a fetch left: its files, and after a review what to post for each project. */
export function Result({ job, state: { projects, get } }: { job: JobInfo; state: FetchProgressState }) {
  const hasFiles = projects.some(({ review, translate }) => (review ? review.summary?.problemsFile : translate?.summary) !== undefined)
  return (
    <>
      <Panel title={strings.files}>
        {hasFiles ? <RunFiles job={job} /> : <p>{strings.noFiles}</p>}
        <p><a href="/fetch">{strings.another}</a></p>
      </Panel>
      {get === 'waiting' && <Replies id={job.id} />}
    </>
  )
}

/** A fetch has one locale, so it is so for each of its replies, and is said once. The settings make templates for their own locale alone. */
function NoTemplate({ canMake }: { canMake: boolean }) {
  if (canMake) return <Callout tone="accent" action={<Button href="/settings?tab=replies">{runStrings.makeTemplate}</Button>}>{runStrings.noTemplate}</Callout>
  return <Callout tone="accent">{`${runStrings.noTemplate} ${runStrings.otherLocale}`}</Callout>
}

/** One for each request: a plugin and its readme are one. Each has a requester of its own, so each is filled in by itself. */
function Replies({ id }: { id: string }) {
  const replies = useApi<RepliesAnswer>(`/api/runs/${encodeURIComponent(id)}/replies`)
  return (
    <Loaded from={replies} label={strings.looking}>
      {({ replies }) => (
        <>
          {replies.some(({ answer }) => answer.templates.length === 0) && <NoTemplate canMake={replies.some(({ answer }) => answer.canMakeTemplate === true)} />}
          {replies.map(({ unit, inputs, answer }) => <Reply key={unit} id={id} unit={unit} first={answer} title={strings.replyFor(inputs)} isWhole isTold />)}
        </>
      )}
    </Loaded>
  )
}
