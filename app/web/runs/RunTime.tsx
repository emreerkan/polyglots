import { useMemo } from 'react'
import { clockOf, elapsedMs } from '../../src/progress/clock.js'
import type { JobEvent, JobInfo } from '../../src/serve/api-types.js'
import { useNow } from '../lib/use-now.js'
import { clockText } from '../ui/index.js'
import { strings } from './strings.js'

/** How long something has gone on, as "1:40", which goes on each second. For the `time` of a ProgressBar: since the batch in progress was begun. */
export function Elapsed({ since }: { since: number }) {
  return <>{clockText(useNow(true) - since)}</>
}

/** How long a run has worked, without its pauses, for the words after its RunTag in a list: "Running for 12:30", "Paused after 12:30". */
export function RunLasts({ job: { state, startedAt }, events }: { job: Pick<JobInfo, 'state' | 'startedAt'>; events: ReadonlyArray<JobEvent> }) {
  const { time } = useWorked(startedAt, events)
  return <>{state === 'running' ? strings.lasts(time) : strings.lasted(time)}</>
}

/** The time that a run has worked until now, each second anew. */
function useWorked(startedAt: number, events: ReadonlyArray<JobEvent>) {
  const clock = useMemo(() => clockOf(events.map(({ event }) => event), startedAt), [events, startedAt])
  const isPaused = clock.stoppedAt !== undefined
  const now = useNow(!isPaused)
  return { clock, isPaused, now, time: clockText(elapsedMs(clock, now)) }
}

export interface RunTimeProps {
  job: Pick<JobInfo, 'startedAt'>
  events: ReadonlyArray<JobEvent>
  /** When something was last heard from inside the batch in progress, for a kind of run that tells of it. */
  lastSignAt?: number | undefined
}

/** How long a run has worked, without its pauses. For one that goes on: that it does is all that some minutes of a batch have to show. */
export function RunTime({ job: { startedAt }, events, lastSignAt }: RunTimeProps) {
  const { clock, isPaused, now, time } = useWorked(startedAt, events)
  return (
    <p>
      {isPaused ? strings.pausedAfter(time) : clock.pausedMs > 0 ? strings.runningWithoutPauses(time) : strings.runningFor(time)}
      {lastSignAt !== undefined && ` · ${strings.lastSign(clockText(now - lastSignAt))}`}
    </p>
  )
}
