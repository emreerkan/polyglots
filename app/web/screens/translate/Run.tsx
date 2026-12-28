import Languages from 'lucide-react/icons/languages'
import { useMemo, useState } from 'react'
import type { JobEvent, JobInfo } from '../../../src/serve/api-types.js'
import type { TranslateEvent } from '../../../src/progress/events.js'
import { reduceProgress } from '../../../src/progress/translate.js'
import { useJob } from '../../lib/use-job.js'
import { inWindow, LatestStrings, messagesOf, ProblemReport } from '../../runs/index.js'
import { Button, Callout, EmptyState, Loaded, PageHeader } from '../../ui/index.js'
import { Progress } from './Progress.js'
import { Result } from './Result.js'
import { strings } from './strings.js'

/** One translation by its id: how it goes, or what came of it. */
export function Run({ id }: { id: string }) {
  const run = useJob(id)
  // One of another kind has events that say something else.
  if (run.error?.status === 404 || (run.data !== undefined && run.data.job.kind !== 'translate')) {
    return (
      <EmptyState icon={Languages} title={strings.notFound} isPage action={<Button href="/translate">{strings.translateAFile}</Button>}>
        {strings.notFoundWhy}
      </EmptyState>
    )
  }
  return (
    <>
      {run.data === undefined && <PageHeader title={strings.title} />}
      <Loaded from={run} label={strings.loading}>
        {({ job, events }) => <Translation job={job} events={events} onControlled={run.reload} />}
      </Loaded>
    </>
  )
}

function Translation({ job, events, onControlled }: { job: JobInfo; events: ReadonlyArray<JobEvent>; onControlled: () => void }) {
  // Those the command line adds pass through the reducer without a trace.
  const said = useMemo(() => events.map(({ event }) => event as unknown as TranslateEvent), [events])
  const state = useMemo(() => reduceProgress(said), [said])
  const { project, locale } = said.find((e) => e.type === 'start') ?? {}
  const skipped = said.flatMap((e) => (e.type === 'batch-skipped' ? [strings.batchSkipped(e.index, e.size, inWindow(e.reason))] : []))
  const warnings = messagesOf(events, 'warning')
  const isGoing = job.endedAt === undefined
  // An end that is seen to come is news. One that was there when the page was
  // opened is not.
  const [wasGoing] = useState(isGoing)

  return (
    <>
      <PageHeader section={strings.title} title={project ?? job.title}>
        {state.started ? (
          <>
            {project !== undefined && <><bdi dir="auto"><code>{job.title}</code></bdi> · </>}
            {strings.size(state.pending, state.total)}
          </>
        ) : undefined}
      </PageHeader>
      {isGoing ? (
        <Progress job={job} state={state} events={events} onControlled={onControlled} />
      ) : (
        <Result job={job} state={state} errors={messagesOf(events, 'error')} isNews={wasGoing} />
      )}
      {skipped.length > 0 && <Callout tone="warn" title={strings.notTranslated}>{skipped.map((one, i) => <p key={i}>{one}</p>)}</Callout>}
      {warnings.length > 0 && <Callout tone="warn">{warnings.map((warning, i) => <p key={i}>{warning}</p>)}</Callout>}
      {!isGoing && <ProblemReport job={job} />}
      {(isGoing || state.done > 0) && (
        <LatestStrings events={events} locale={locale} note={state.started ? strings.decided(state.done, state.pending) : undefined} />
      )}
    </>
  )
}
