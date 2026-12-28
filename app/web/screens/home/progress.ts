import type { JobEvent, JobInfo } from '../../../src/serve/api-types.js'
import type { ReviewEvent, TranslateEvent } from '../../../src/progress/events.js'
import { reduceFetch, type FetchEvent, type ProjectState } from '../../../src/progress/fetch.js'
import { barDone, barTotal, reduceReviewProgress } from '../../../src/progress/review.js'
import { reduceProgress } from '../../../src/progress/translate.js'
import { intentOf, refusalOf, timeNote } from '../../runs/index.js'
import type { ProgressBarProps } from '../../ui/index.js'
import { strings } from './strings.js'

interface Batches {
  /** The number of the one that runs now, or undefined between two. */
  at: number | undefined
  done: number
  total: number
  /** Of the time that is left. */
  time: string | undefined
}

/** The batches of a run over one file, by the reducer of its kind. */
function batchesOf(job: JobInfo, events: ReadonlyArray<JobEvent>): Batches {
  const said = events.map(({ event }) => event as unknown)
  if (job.kind === 'translate') {
    const { batch, inFlight, batchesDone, remainingMs } = reduceProgress(said as TranslateEvent[])
    return { at: inFlight ? batch?.index : undefined, done: batchesDone, total: batch?.of ?? 0, time: timeNote(batchesDone, batch?.of ?? 0, remainingMs) }
  }
  const state = reduceReviewProgress(said as ReviewEvent[])
  // Before the first batch the bar has those of an earlier review alone, and
  // would be full.
  const total = state.batchesTotal === 0 ? 0 : barTotal(state)
  return { at: state.inFlight ? state.skippedBatches + state.batchIndex : undefined, done: barDone(state), total, time: timeNote(state.batchesDone, state.batchesTotal, state.remainingMs) }
}

const FINISHED: ReadonlyArray<ProjectState> = ['done', 'failed', 'stopped', 'refused']

/** The files of a fetch. Undefined until it has looked up every project, since only then is it known how many there are. */
function filesOf(events: ReadonlyArray<JobEvent>): { done: number; total: number; isInBatch: boolean } | undefined {
  const { phase, projects, toDownload } = reduceFetch(events.map(({ event }) => event as unknown as FetchEvent), { now: Date.now() })
  if (phase === 'checking' || toDownload === 0) return undefined
  const files = projects.filter(({ count }) => count !== undefined)
  return { done: files.filter(({ state }) => FINISHED.includes(state)).length, total: toDownload, isInBatch: files.some(({ review, translate }) => (review ?? translate)?.inFlight === true) }
}

/** How far a run is, in one line. Its own screen says the rest. */
export function progressOf(job: JobInfo, events: ReadonlyArray<JobEvent>): ProgressBarProps {
  const intent = intentOf(job, events)
  // A run over several files has the events of all of them in one list, and
  // files go side by side, so the reducers of one file would add them up.
  const isOverFiles = events.some(({ event }) => event.type === 'item-start')
  const files = isOverFiles && job.kind === 'fetch' ? filesOf(events) : undefined
  const { at, done, total, time } = isOverFiles ? { at: undefined, done: 0, total: 0, time: undefined } : batchesOf(job, events)
  const note =
    refusalOf(events) !== undefined ? strings.stopsItself
    : intent === 'stop' ? strings.stops
    : intent === 'pause' ? ((isOverFiles ? files?.isInBatch === false : at === undefined) ? undefined : strings.pauses)
    : time
  const line = note === undefined ? {} : { note }
  if (files !== undefined) return { label: strings.filesOf(files.done, files.total), ...line, value: files.done, max: files.total, isWorking: files.isInBatch, isPaused: intent === 'pause' && !files.isInBatch }
  if (isOverFiles) return { label: strings.filesDone(events.filter(({ event }) => event.type === 'item-end').length), ...line }
  if (total === 0) return { label: strings.starting, ...line }
  return {
    label: at === undefined ? strings.batchesDone(done, total) : strings.batchOf(at, total),
    ...line,
    value: done,
    max: total,
    isWorking: at !== undefined,
    isPaused: intent === 'pause' && at === undefined,
  }
}

/** What the window of the run is called: the project, where the run is over one file that names it. */
export function titleOf(job: JobInfo, events: ReadonlyArray<JobEvent>): string {
  const project = events.find(({ event }) => event.type === 'start' && !('item' in event))?.event.project
  return typeof project === 'string' ? project : job.title
}
