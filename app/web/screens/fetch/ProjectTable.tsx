import type { FetchProgressState, ProjectProgress, ProjectState } from '../../../src/progress/fetch.js'
import { barDone, barTotal } from '../../../src/progress/review.js'
import { Elapsed, inWindow, Lookups } from '../../runs/index.js'
import { Table, Tag, type Tone } from '../../ui/index.js'
import { listAddress } from './list-address.js'
import { strings } from './strings.js'

const TONES: Partial<Record<ProjectState, Tone>> = { working: 'accent', done: 'success', failed: 'danger', refused: 'danger', unreachable: 'warn', 'not-found': 'warn' }

/** How far the run of a project is, from 0 to 1. */
export function shareOf({ state, review, translate }: ProjectProgress): number {
  if (state !== 'working') return ['done', 'failed', 'stopped', 'refused', 'not-started'].includes(state) ? 1 : 0
  if (review) return barTotal(review) === 0 ? 0 : barDone(review) / barTotal(review)
  return translate && translate.pending > 0 ? translate.done / translate.pending : 0
}

/**
 * Why nothing was got from translate.wordpress.org, in fixed words. The reason
 * itself can have the address that was asked, the beginning of whatever
 * answered, or the path of the person's own folder.
 */
const notGot = (reason: string, otherwise: string): string => (reason.startsWith('rate limited') ? strings.slowDown : otherwise)

/** What there is to say of a project beside its state. */
function sayOf({ state, reason, count, review, translate }: ProjectProgress, get: FetchProgressState['get']): string {
  if (state === 'not-found') return strings.notThere
  // The state says it already, and its reason says it in other words.
  if (state === 'nothing') return ''
  if (state === 'unreachable') return notGot(reason ?? '', strings.noAnswer)
  // One whose own run has failed has that run beside it, and its reason is
  // what a person can put right.
  if (state === 'failed' && !review && !translate) return notGot(reason ?? '', strings.notDownloaded)
  if (reason !== undefined) return inWindow(reason)
  if (state === 'working') {
    if (review && review.batchesTotal > 0) return strings.batchOf(Math.min(barDone(review) + (review.inFlight ? 1 : 0), barTotal(review)), barTotal(review))
    if (translate?.batch) return strings.batchOf(translate.batch.index, translate.batch.of)
    return strings.reading
  }
  if (review?.summary) {
    const { approvable, repaired, written, pending, unreviewed } = review.summary
    return [
      (get === 'approved' ? strings.reviewedAgain : strings.reviewed)(approvable, repaired, written - repaired),
      ...(unreviewed > 0 ? [strings.inFailedBatches(unreviewed)] : []),
      ...(pending > 0 ? [strings.leftUndone(pending)] : []),
    ].join(', ')
  }
  if (translate?.summary) {
    const { translated, fromTm, skipped, stopped } = translate.summary
    return [
      strings.translated(translated, fromTm, translate.fuzzy),
      ...(skipped > 0 ? [strings.inFailedBatches(skipped)] : []),
      ...(stopped === undefined ? [] : [inWindow(stopped)]),
    ].join(', ')
  }
  return count === undefined ? '' : strings.thereIs(count)
}

/** After "Batch 2 of 6", how long that one has taken. */
function BatchTime({ project: { state, review, translate } }: { project: ProjectProgress }) {
  const run = review ?? translate
  return state === 'working' && run?.inFlight === true && run.openedAt !== undefined ? <> · <Elapsed since={run.openedAt} /></> : null
}

/** Under it, what its agent does. Between two batches as well, or the rows below would move up and down again. */
function BatchLookups({ project: { state, review, translate } }: { project: ProjectProgress }) {
  const run = review ?? translate
  const hasBatches = (review?.batchesTotal ?? 0) > 0 || translate?.batch !== undefined
  return state === 'working' && run !== undefined && hasBatches ? <Lookups run={run} /> : null
}

/** Every project of the list, with what became of it so far. */
export function ProjectTable({ state: { projects, get } }: { state: FetchProgressState }) {
  return (
    <>
      <Table
        label={strings.projects}
        rows={projects.map((project) => ({ id: project.input, project }))}
        columns={[
          { id: 'name', label: strings.columns.name, render: ({ project }) => <bdi>{project.input}</bdi> },
          { id: 'state', label: strings.columns.state, render: ({ project }) => <><Tag tone={TONES[project.state] ?? 'neutral'}>{strings.states[project.state]}</Tag><div>{sayOf(project, get)}<BatchTime project={project} /></div><BatchLookups project={project} /></> },
        ]}
      />
      {projects.filter(({ suggestions }) => suggestions.length > 0).map(({ input, suggestions }) => (
        <p key={input}>
          {strings.meant(input)}{' '}
          {suggestions.map(({ path, name }, i) => <span key={path}>{i > 0 && ', '}<a href={listAddress([path], get)}><bdi dir="auto">{name}</bdi></a></span>)}?
        </p>
      ))}
    </>
  )
}
