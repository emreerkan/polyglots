import CircleCheck from 'lucide-react/icons/circle-check'
import { useMemo, useState } from 'react'
import type { JobEvent, JobInfo } from '../../../src/serve/api-types.js'
import type { ReviewEvent } from '../../../src/progress/events.js'
import { reduceReviewProgress } from '../../../src/progress/review.js'
import { useJob } from '../../lib/use-job.js'
import { LatestStrings } from '../../runs/index.js'
import { Button, Callout, EmptyState, Loaded, PageHeader } from '../../ui/index.js'
import { Progress } from './Progress.js'
import { Result } from './Result.js'
import { strings } from './strings.js'

/** One review by its id: how it goes, or what came of it. */
export function Run({ id }: { id: string }) {
  const run = useJob(id)
  // One of another kind has events that say something else. No link leads
  // here with one.
  if (run.error?.status === 404 || (run.data !== undefined && run.data.job.kind !== 'review')) {
    return (
      <EmptyState icon={CircleCheck} title={strings.notFound} isPage action={<Button href="/review">{strings.reviewAFile}</Button>}>
        {strings.notFoundWhy}
      </EmptyState>
    )
  }
  return (
    <>
      {run.data === undefined && <PageHeader title={strings.title} />}
      <Loaded from={run} label={strings.loading}>
        {({ job, events }) => <Review job={job} events={events} onControlled={run.reload} />}
      </Loaded>
    </>
  )
}

const messagesOf = (events: ReadonlyArray<JobEvent>, type: string): string[] =>
  events.flatMap(({ event }) => (event.type === type && typeof event.message === 'string' ? [event.message] : []))

function Review({ job, events, onControlled }: { job: JobInfo; events: ReadonlyArray<JobEvent>; onControlled: () => void }) {
  // Those the command line adds, `job` and `exit` among them, pass through the
  // reducer without a trace.
  const said = useMemo(() => events.map(({ event }) => event as unknown as ReviewEvent), [events])
  const state = useMemo(() => reduceReviewProgress(said), [said])
  const { project, reviewer, locale } = said.find((e) => e.type === 'start') ?? {}
  // Counted on from the batches of an earlier review, as the bar is.
  const failures = said.flatMap((e) => (e.type === 'batch-failed' ? [strings.batchFailed(state.skippedBatches + e.index, e.size, e.reason)] : []))
  const { approved, repaired, flagged, unreviewed } = state.outcomes
  // What the memory and an earlier review settled is decided as well.
  const decided = approved + repaired + flagged + unreviewed + state.memoryApproved + state.memoryRepaired + state.cachedEntries
  const isGoing = job.endedAt === undefined
  // An end that is seen to come is news. One that was there when the page was
  // opened is not.
  const [wasGoing] = useState(isGoing)
  const warnings = messagesOf(events, 'warning')

  return (
    <>
      <PageHeader section={strings.title} title={project ?? job.title}>
        {state.started ? (
          <>
            {project !== undefined && <><bdi dir="auto"><code>{job.title}</code></bdi> · </>}
            {strings.size(state.total)}
            {reviewer !== undefined && ` · ${reviewer}`}
          </>
        ) : undefined}
      </PageHeader>
      {isGoing ? (
        <Progress job={job} state={state} events={events} onControlled={onControlled} />
      ) : (
        <Result job={job} state={state} errors={messagesOf(events, 'error')} isNews={wasGoing} />
      )}
      {failures.length > 0 && (
        <Callout tone="warn" title={strings.notReviewed}>{failures.map((failure, i) => <p key={i}>{failure}</p>)}</Callout>
      )}
      {(warnings.length > 0 || state.markerIgnored !== undefined) && (
        <Callout tone="warn">
          {state.markerIgnored !== undefined && <p>{strings.markerIgnored}</p>}
          {warnings.map((warning, i) => <p key={i}>{warning}</p>)}
        </Callout>
      )}
      {/* The result has the counts and the file with all of them. */}
      {state.summary === undefined && (isGoing || state.batchesDone > 0) && <LatestStrings events={events} locale={locale} note={state.started ? strings.decided(decided, state.reviewable) : undefined} />}
    </>
  )
}
