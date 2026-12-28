import type { JobEvent, JobInfo } from '../../../src/serve/api-types.js'
import type { FetchProgressState } from '../../../src/progress/fetch.js'
import { RunControls } from '../../runs/index.js'
import { Panel, ProgressBar, type ProgressBarProps } from '../../ui/index.js'
import { shareOf } from './ProjectTable.js'
import { strings } from './strings.js'

/** Where the bar is, and what it says. The projects count alike, however many strings each has: how many is not known before they are looked up. */
function barOf(state: FetchProgressState, held: 'pause' | 'stop' | undefined): ProgressBarProps {
  const { phase, projects, checked, toCheck, downloaded, toDownload, overall } = state
  const isWorking = projects.some((project) => project.state === 'working')
  const note =
    held === 'stop' ? (isWorking ? strings.willStop : strings.stopping)
    : held === 'pause' ? (phase === 'working' ? strings.willPause : strings.willPauseFirst)
    : overall?.remainingMs === undefined || overall.remainingMs === 0 ? undefined
    : (overall.upperBound ? strings.atMost : strings.left)(overall.remainingMs)
  const said = note === undefined ? {} : { note }
  if (toCheck === 0) return { label: strings.starting, ...said }
  if (phase === 'checking') return { label: strings.lookingUp(Math.min(checked + 1, toCheck), toCheck), value: checked, max: toCheck, ...said }
  if (phase === 'downloading') return { label: strings.downloading(Math.min(downloaded + 1, toDownload), toDownload), value: downloaded, max: toDownload, ...said }
  const run = projects.filter(({ count }) => count !== undefined)
  const isPaused = held === 'pause' && !projects.some(({ review, translate }) => (review ?? translate)?.inFlight)
  return {
    label: strings.doneOf(overall?.done ?? 0, toDownload),
    value: run.reduce((sum, project) => sum + shareOf(project), 0),
    max: toDownload,
    isPaused,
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
      <RunControls job={job} events={events} stopTitle={strings.stopTitle} onControlled={onControlled}>{strings.stopWhat}</RunControls>
    </Panel>
  )
}
