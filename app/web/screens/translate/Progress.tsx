import type { JobEvent, JobInfo } from '../../../src/serve/api-types.js'
import type { ProgressState } from '../../../src/progress/translate.js'
import { Elapsed, intentOf, Lookups, RunControls, RunTime, timeNote } from '../../runs/index.js'
import { Panel, ProgressBar, StatGrid, StatTile, type ProgressBarProps } from '../../ui/index.js'
import { strings } from './strings.js'

/** What became of the strings so far. */
export function Counts({ state }: { state: ProgressState }) {
  return (
    <StatGrid>
      <StatTile value={state.translated} label={strings.translated} />
      <StatTile value={state.fuzzy} label={strings.fuzzy} />
      <StatTile value={state.fromTm} label={strings.fromMemory} />
      {state.skipped > 0 && <StatTile value={state.skipped} label={strings.skipped} />}
    </StatGrid>
  )
}

/** Where the bar is, and what it says. It counts strings, as the terminal app's does, since the memory fills many of them at once. */
function barOf(state: ProgressState, intent: 'pause' | 'stop' | undefined): ProgressBarProps {
  if (!state.started) return { label: strings.starting }
  const isPaused = state.paused && intent === 'pause'
  const at = {
    value: state.done,
    max: state.pending,
    isPaused,
    isWorking: state.inFlight,
    ...(state.inFlight && state.openedAt !== undefined ? { time: <Elapsed since={state.openedAt} /> } : {}),
  }
  if (state.batch === undefined) {
    if (isPaused) return { ...at, label: strings.pausedFirst }
    return { label: strings.fromMemoryFirst, ...(intent === undefined ? {} : { note: intent === 'stop' ? strings.stopping : strings.willPause }) }
  }
  const { index, of } = state.batch
  if (isPaused) return { ...at, label: strings.pausedAfter(state.batchesDone, of) }
  const note =
    intent === 'stop' ? (state.inFlight ? strings.willStop : strings.stopping)
    : intent === 'pause' ? strings.willPause
    : [state.phase && strings.phases[state.phase.name], timeNote(state.batchesDone, of, state.remainingMs)].filter((part) => part !== undefined).join(' · ')
  return { ...at, label: state.inFlight ? strings.batchOf(index, of) : strings.batchesDone(state.batchesDone, of), ...(note === '' ? {} : { note }) }
}

interface ProgressProps {
  job: JobInfo
  state: ProgressState
  events: ReadonlyArray<JobEvent>
  onControlled: () => void
}

export function Progress({ job, state, events, onControlled }: ProgressProps) {
  return (
    <Panel>
      <ProgressBar {...barOf(state, intentOf(job, events))} />
      {state.batch !== undefined && <Lookups count={state.lookups} />}
      <RunTime job={job} events={events} lastSignAt={state.phase?.since} />
      <Counts state={state} />
      <RunControls job={job} events={events} stopTitle={strings.stopTitle} onControlled={onControlled}>{strings.stopWhat}</RunControls>
    </Panel>
  )
}
