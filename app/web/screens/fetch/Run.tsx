import ArrowDownToLine from 'lucide-react/icons/arrow-down-to-line'
import { useMemo, useState } from 'react'
import { reduceFetch, type FetchEvent } from '../../../src/progress/fetch.js'
import type { JobEvent, JobInfo } from '../../../src/serve/api-types.js'
import { useJob } from '../../lib/use-job.js'
import { intentOf, inWindow, LatestStrings, messagesOf, ProblemReport } from '../../runs/index.js'
import { Button, Callout, EmptyState, Loaded, PageHeader, Panel } from '../../ui/index.js'
import { Progress } from './Progress.js'
import { ProjectTable } from './ProjectTable.js'
import { Ending, Result } from './Result.js'
import { strings } from './strings.js'

/** One fetch by its id: how it goes, or what came of it. */
export function Run({ id }: { id: string }) {
  const run = useJob(id)
  // One of another kind has events that say something else.
  if (run.error?.status === 404 || (run.data !== undefined && run.data.job.kind !== 'fetch')) {
    return (
      <EmptyState icon={ArrowDownToLine} title={strings.notFound} isPage action={<Button href="/fetch">{strings.fetchProjects}</Button>}>
        {strings.notFoundWhy}
      </EmptyState>
    )
  }
  return (
    <>
      {run.data === undefined && <PageHeader title={strings.title} />}
      <Loaded from={run} label={strings.loading}>
        {({ job, events }) => <Fetch job={job} events={events} onControlled={run.reload} />}
      </Loaded>
    </>
  )
}

/** The warnings of a run, each with the project that it is about. */
function warningsOf(events: ReadonlyArray<JobEvent>): string[] {
  return events.flatMap(({ event }) => {
    if (event.type !== 'warning' || typeof event.message !== 'string') return []
    const { input } = (event.item ?? {}) as { input?: string }
    return [input === undefined ? inWindow(event.message) : `${input}: ${inWindow(event.message)}`]
  })
}

function Fetch({ job, events, onControlled }: { job: JobInfo; events: ReadonlyArray<JobEvent>; onControlled: () => void }) {
  const isGoing = job.endedAt === undefined
  const held = intentOf(job, events)
  const state = useMemo(
    () => reduceFetch(events.map(({ event }) => event as unknown as FetchEvent), { now: Date.now(), held, isOver: !isGoing }),
    [events, held, isGoing],
  )
  // An end that is seen to come is news. One that was there when the page was
  // opened is not.
  const [wasGoing] = useState(isGoing)
  const warnings = warningsOf(events)
  // One that was ended by force has no last word, and only a person does that.
  const isStopped = held === 'stop' || !events.some(({ event }) => event.type === 'exit')

  return (
    <>
      <PageHeader section={strings.title} title={job.title}>{state.get && strings.about[state.get]}</PageHeader>
      {isGoing ? (
        <Progress job={job} state={state} events={events} held={held} onControlled={onControlled} />
      ) : (
        <Ending job={job} state={state} isStopped={isStopped} errors={messagesOf(events, 'error')} isNews={wasGoing} />
      )}
      {state.projects.length > 0 && <Panel title={strings.projects}><ProjectTable state={state} /></Panel>}
      {!isGoing && state.projects.length > 0 && <Result job={job} state={state} />}
      {warnings.length > 0 && <Callout tone="warn">{warnings.map((warning, i) => <p key={i}>{warning}</p>)}</Callout>}
      {!isGoing && <ProblemReport job={job} />}
      {isGoing && state.phase === 'working' && <LatestStrings events={events} locale={state.locale} />}
    </>
  )
}
