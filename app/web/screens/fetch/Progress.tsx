import type { JobEvent, JobInfo } from '../../../src/serve/api-types.js'
import type { FetchProgressState } from '../../../src/progress/fetch.js'
import type { ReviewProgressState } from '../../../src/progress/review.js'
import type { ProgressState } from '../../../src/progress/translate.js'
import { RunControls, RunTime, timeNote } from '../../runs/index.js'
import { Panel, ProgressBar, type ProgressBarProps } from '../../ui/index.js'
import { shareOf } from './ProjectTable.js'
import { strings } from './strings.js'

const batchesOf = (run: ReviewProgressState | ProgressState): number => ('batchesTotal' in run ? run.batchesTotal : (run.batch?.of ?? 0))

/** Where the bar is, and what it says. The projects count alike, however many strings each has: how many is not known before they are looked up. */
function barOf(state: FetchProgressState, held: 'pause' | 'stop' | undefined): ProgressBarProps {
  const { phase, projects, checked, toCheck, downloaded, toDownload, overall } = state
  const isWorking = projects.some((project) => project.state === 'working')
  const runs = projects.flatMap(({ review, translate }) => review ?? translate ?? [])
  const batchesDone = runs.reduce((sum, run) => sum + run.batchesDone, 0)
  const note =
    held === 'stop' ? (isWorking ? strings.willStop : strings.stopping)
    : held === 'pause' ? (phase === 'working' ? strings.willPause : strings.willPauseFirst)
    // Before a batch of any project has ended. Not while none has begun: with
    // the rules alone there never is one.
    : batchesDone === 0 && runs.some((run) => run.inFlight) ? timeNote(0, toDownload > 1 ? Infinity : batchesOf(runs[0]!), undefined)
    : overall?.remainingMs === undefined || overall.remainingMs === 0 ? undefined
    : (overall.upperBound ? strings.atMost : strings.left)(overall.remainingMs)
  const said = note === undefined ? {} : { note }
  if (toCheck === 0) return { label: strings.starting, ...said }
  if (phase === 'checking') return { label: strings.lookingUp(Math.min(checked + 1, toCheck), toCheck), value: checked, max: toCheck, isWorking: true, ...said }
  if (phase === 'downloading') return { label: strings.downloading(Math.min(downloaded + 1, toDownload), toDownload), value: downloaded, max: toDownload, isWorking: true, ...said }
  const run = projects.filter(({ count }) => count !== undefined)
  const isPaused = held === 'pause' && !runs.some((run) => run.inFlight)
  return {
    label: strings.doneOf(overall?.done ?? 0, toDownload),
    value: run.reduce((sum, project) => sum + shareOf(project), 0),
    max: toDownload,
    isPaused,
    isWorking: runs.some((run) => run.inFlight),
    ...(isPaused ? { note: strings.isPaused } : said),
  }
}

interface ProgressProps {
  job: JobInfo
  state: FetchProgressState
  events: ReadonlyArray<JobEvent>
  held: 'pause' | 'stop' | undefined
  onControlled: () => void
}

export function Progress({ job, state, events, held, onControlled }: ProgressProps) {
  return (
    <Panel>
      <ProgressBar {...barOf(state, held)} />
      <RunTime job={job} events={events} />
      <RunControls job={job} events={events} stopTitle={strings.stopTitle} onControlled={onControlled}>{strings.stopWhat}</RunControls>
    </Panel>
  )
}
