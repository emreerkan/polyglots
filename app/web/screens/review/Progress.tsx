import type { JobEvent, JobInfo } from '../../../src/serve/api-types.js'
import { barDone, barTotal, type ReviewProgressState } from '../../../src/progress/review.js'
import { Elapsed, intentOf, Lookups, RunControls, RunTime, timeNote } from '../../runs/index.js'
import { Panel, ProgressBar, type ProgressBarProps } from '../../ui/index.js'
import { Counts } from './Counts.js'
import { strings } from './strings.js'

/** Where the bar is, and what it says: the words of the terminal app's line. */
function barOf(state: ReviewProgressState, intent: 'pause' | 'stop' | undefined): ProgressBarProps {
  if (!state.started) return { label: strings.starting }
  const done = barDone(state)
  const total = barTotal(state)
  const isPaused = state.paused && intent === 'pause'
  // Before the first batch. What an earlier review did is known already, and
  // how much is left is not: the bar would be full.
  if (state.batchesTotal === 0) {
    if (isPaused) return { label: strings.pausedFirst, value: 0, max: 1, isPaused }
    return { label: state.skippedBatches > 0 ? strings.startingAgain : strings.checkingRules, ...(intent === undefined ? {} : { note: intent === 'stop' ? strings.stopping : strings.willPauseFirst }) }
  }
  const at = {
    value: done,
    max: total,
    isPaused,
    isWorking: state.inFlight,
    ...(state.inFlight && state.openedAt !== undefined ? { time: <Elapsed since={state.openedAt} /> } : {}),
  }
  if (isPaused) return { ...at, label: strings.pausedAfter(done, total) }
  const label = state.inFlight ? strings.batchOf(state.skippedBatches + state.batchIndex, total) : strings.batchesDone(done, total)
  const note =
    intent === 'stop' ? (state.inFlight ? strings.willStop : strings.stopping)
    : intent === 'pause' ? strings.willPause
    : timeNote(state.batchesDone, state.batchesTotal, state.remainingMs)
  return { ...at, label, ...(note === undefined ? {} : { note }) }
}

interface ProgressProps {
  job: JobInfo
  state: ReviewProgressState
  events: ReadonlyArray<JobEvent>
  onControlled: () => void
}

export function Progress({ job, state, events, onControlled }: ProgressProps) {
  return (
    <Panel>
      <ProgressBar {...barOf(state, intentOf(job, events))} />
      {state.batchesTotal > 0 && <Lookups count={state.lookups} />}
      <RunTime job={job} events={events} />
      <Counts state={state} />
      <RunControls job={job} events={events} stopTitle={strings.stopTitle} onControlled={onControlled}>{strings.stopWhat}</RunControls>
    </Panel>
  )
}
