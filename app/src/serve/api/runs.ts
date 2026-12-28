import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { GLOB_MAGIC } from '../../cli/args.js'
import { configuredLocale } from '../../config.js'
import { renderReply } from '../../cli/templates.js'
import { endOfJob, replyUnits, type BatchSummary, type ProjectEnd, type ReplyUnit } from '../../commands/fetch-report.js'
import type { ProjectOutcome } from '../../commands/batch.js'
import { liveRuns } from '../../jobs/runs.js'
import { jobsDbFile } from '../../paths.js'
import { chooseTemplate, fillBatchReply, listTemplates, normaliseRequester, replyCaution, templateFile } from '../../reply/templates.js'
import { buildReport, noLinkReason } from '../../review/message.js'
import { readOnly } from '../../storage/read-only.js'
import type { ReviewSummary } from '../../types.js'
import type { ControlRequest, ElsewhereRun, FileInfo, JobInfo, RepliesAnswer, ReplyAnswer, RunDetail, RunInfo } from '../api-types.js'
import { JobsClosedError, type JobManager } from '../jobs.js'
import { fieldsOf } from '../fields.js'
import { eventForPage } from '../page-text.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'
import { takeUpload } from './files.js'
import { runKinds } from './run-kinds/index.js'

/** How many events are read at a time. A long run has many thousands, and reading them all at once holds up every other request. */
const EVENTS_PAGE = 500

const WORDS: readonly unknown[] = ['pause', 'resume', 'stop', 'end'] satisfies Array<ControlRequest['word']>

export function jobOf(jobs: JobManager, id: string | undefined): JobInfo {
  const job = jobs.list().find((one) => one.id === id)
  if (job === undefined) throw new ApiError(404, 'No such run.')
  return job
}

/** A job as the page is told of it: with the ids of the files that it was started with. */
function told(job: JobInfo, { jobs, files }: Services): JobInfo {
  const known = jobs.pathsOf(job.id).flatMap((path) => {
    try {
      const { id, name } = files.issue(path)
      return [{ id, name }]
    } catch {
      // Whatever it is, the file cannot be used, and the rest of what is known
      // of the runs must reach the page all the same.
      return []
    }
  })
  return { ...job, files: known }
}

/** The number of the last event a page has, or undefined when it has none. */
function afterOf(query: URLSearchParams): number | undefined {
  const after = query.get('after')
  if (after === null) return undefined
  if (!/^\d{1,15}$/.test(after)) throw new ApiError(400, 'after must be the number of an event.')
  return Number(after)
}

async function start({ body, services }: RequestContext): Promise<JobInfo> {
  const fields = fieldsOf(body)
  const kind = fields.kind
  // By the registry's own keys: `constructor` is a name every object has.
  if (typeof kind !== 'string' || !Object.hasOwn(runKinds, kind)) throw new ApiError(400, 'There is no such kind of run.')
  const { args, files, writes, title } = await runKinds[kind as keyof typeof runKinds](fields, services)
  // From here to the start nothing waits, or two requests could both find the
  // file free.
  for (const file of files) {
    // An upload cannot have such a name, but a file somebody put in the folder
    // can. The command line takes a file that is there by its name, and one
    // that has just gone as a pattern for others.
    if (GLOB_MAGIC.test(basename(file))) {
      throw new ApiError(400, `The name of ${basename(file)} has one of * ? [ ] { } in it. Rename the file and choose it again.`)
    }
  }
  // Both would write the same file, or one read what the other is writing.
  for (const file of [...files, ...writes]) {
    const holder = services.jobs.holderOf(file)
    // A name with a `*` in it is no name to a reader.
    if (holder) throw new ApiError(409, `A run already works on ${basename(file).includes('*') ? holder.title : basename(file)}. Wait for it to end, or stop it.`)
  }
  // The person has it for more than the setup now.
  for (const file of files) takeUpload(services, file)
  try {
    return told(services.jobs.start(kind as keyof typeof runKinds, args, title, { files, writes, cwd: services.workingFolder() }), services)
  } catch (err) {
    if (err instanceof JobsClosedError) throw new ApiError(503, 'polyglots is stopping, so no run can start. Open it again first.')
    throw err
  }
}

/** The runs that are in jobs.db and are not jobs of this server. */
function elsewhere(jobs: JobInfo[]): ElsewhereRun[] {
  // Only against the jobs that go on. jobs.db can be deleted and count from 1
  // again, and a number of a process is given again, so an old job says
  // nothing about a run of today.
  const going = jobs.filter((job) => job.endedAt === undefined)
  const own = new Set(going.flatMap((job) => job.runIds))
  const pids = new Set(going.map((job) => job.pid))
  return readOnly(jobsDbFile(), liveRuns, [])
    .filter((run) => !own.has(run.id) && !pids.has(run.pid))
    .map((run) => ({ elsewhere: true, runId: run.id, kind: run.command, title: basename(run.file), startedAt: run.startedAt }))
}

interface Results {
  summaries: Array<Record<string, unknown>>
  /** Each file its events name, in the order they began, with how it ended. */
  items: Map<unknown, { input: string; outcome?: ProjectOutcome<BatchSummary> }>
}

/**
 * The summaries a run has so far, one for each file that it finished, and the
 * files its events name. A run over one file names none, but a fetch is
 * always a batch, and one of a single project names one.
 */
async function resultsOf(jobs: JobManager, id: string): Promise<Results> {
  const summaries: Results['summaries'] = []
  const items: Results['items'] = new Map()
  let after = -1
  for (;;) {
    const page = jobs.events(id, after, EVENTS_PAGE)
    for (const { seq, event } of page) {
      after = seq
      if (event.type === 'done') summaries.push(fieldsOf(event.summary))
      if ('item' in event) {
        const { file, input } = fieldsOf(event.item)
        const known = items.get(file) ?? { input: String(input) }
        items.set(file, known)
        if (event.type === 'item-end') known.outcome = event.outcome as ProjectOutcome<BatchSummary>
      }
    }
    if (page.length < EVENTS_PAGE) return { summaries, items }
    await nextTurn()
  }
}

/** The files a run wrote: the entries a review found something in, or the catalogue a translate filled in place. */
async function filesOf({ params, services }: RequestContext): Promise<FileInfo[]> {
  const { id } = jobOf(services.jobs, params.id)
  const { summaries } = await resultsOf(services.jobs, id)
  const files: FileInfo[] = []
  for (const summary of summaries) {
    const path = 'reviewed' in summary ? summary.problemsFile : summary.file
    if (typeof path !== 'string') continue
    try {
      files.push(services.files.issue(path))
    } catch (err) {
      // Deleted since, or left in a folder that is no longer the working one.
      // Anything else is said, or the page would show a run with no result.
      const isMissing = (err as NodeJS.ErrnoException).code === 'ENOENT'
      if (!isMissing && !(err instanceof ApiError && err.status === 403)) throw err
    }
  }
  return files
}

/** What a run over several files has to post back, as the terminal app and the command line put it together. */
async function unitsOf(id: string | undefined, services: Services): Promise<ReplyUnit[]> {
  const job = jobOf(services.jobs, id)
  // A readme that is still to come makes one unit with its plugin.
  if (job.endedAt === undefined) throw new ApiError(409, 'The run has no result yet.')
  const { items } = await resultsOf(services.jobs, job.id)
  const { wporgUsername } = readConfig(services)
  // From the ends of the files and not from the last event of the run, which
  // has the same: one that was ended by force has reviews that are done, too.
  const rows = [...items.values()].flatMap(({ input, outcome }): Array<{ input: string; end: ProjectEnd }> => (outcome ? [{ input, end: endOfJob(outcome, wporgUsername) }] : []))
  return replyUnits(rows, wporgUsername)
}

/** The reply to the requester, from the same functions as the terminal app's and the command line's. */
async function replyOf({ params, query, services }: RequestContext): Promise<ReplyAnswer> {
  const wanted = query.get('unit')
  if (wanted !== null) {
    const unit = (await unitsOf(params.id, services)).find(({ inputs }) => inputs[0] === wanted)
    if (unit?.review === undefined) throw new ApiError(404, 'There is no reply for this project.')
    return buildUnitReply(unit, unit.review, query, services)
  }
  const job = jobOf(services.jobs, params.id)
  const { summaries, items } = await resultsOf(services.jobs, job.id)
  if (items.size > 1 || summaries.length > 1) throw new ApiError(409, 'This run is over several files, and each has a reply of its own.')
  const [found] = summaries
  // The files of a batch are named as they start, so until it ends another can
  // follow, and the reply for the first would be taken for the one of the run.
  if (found === undefined || (items.size > 0 && job.endedAt === undefined)) {
    throw new ApiError(409, job.endedAt === undefined ? 'The run has no result yet.' : 'The run ended without a result, so there is no reply.')
  }
  if (!('reviewed' in found)) throw new ApiError(409, 'Only a review has a reply.')
  return buildReply(found as unknown as ReviewSummary, query, services)
}

/** The templates of a locale, and the one that is asked for, or stands in when none is. */
function templateOf(locale: string, query: URLSearchParams): { templates: string[]; template: string | undefined } {
  const templates = listTemplates(locale)
  // Empty is none: a page can send a field nobody filled in.
  const wanted = query.get('template') || undefined
  const template = chooseTemplate(templates, wanted)
  if (template === undefined && wanted !== undefined) throw new ApiError(404, 'There is no such reply template.')
  return { templates, template }
}

function buildUnitReply({ message, noLink }: ReplyUnit, review: NonNullable<ReplyUnit['review']>, query: URLSearchParams, services: Services): ReplyAnswer {
  const { templates, template } = templateOf(review.locale, query)
  // As in buildReply: the page offers to make a template only where the settings can.
  const canMake = templates.length === 0 && configuredLocale(readConfig(services)) === review.locale
  const answer = { templates, ...(canMake ? { canMakeTemplate: true as const } : {}), ...(message === undefined ? {} : { message }), ...(noLink === undefined ? {} : { noLink }) }
  if (template === undefined) return answer
  const text = readFileSync(templateFile(review.locale, template), 'utf8')
  const caution = replyCaution({ needsReview: review.flagged, unreviewed: 0 }, 'string')
  return {
    ...answer,
    template,
    reply: fillBatchReply(text, { review, ...(message === undefined ? {} : { message }) }, normaliseRequester(query.get('requester') ?? undefined)),
    ...(caution === undefined ? {} : { caution }),
  }
}

function buildReply(summary: ReviewSummary, query: URLSearchParams, services: Services): ReplyAnswer {
  const config = readConfig(services)
  const { wporgUsername } = config
  const { templates, template } = templateOf(summary.locale, query)
  const message = buildReport(summary, wporgUsername)
  const noLink = noLinkReason(summary, wporgUsername)
  const reply =
    template === undefined
      ? undefined
      : renderReply(
          { locale: summary.locale, name: template, summary, wporgUsername, requester: normaliseRequester(query.get('requester') ?? undefined) },
          (file) => readFileSync(file, 'utf8'),
        )
  // About the verdict in the reply, so with no reply there is none.
  const caution = reply === undefined ? undefined : replyCaution(summary, 'string')
  return {
    templates,
    ...(templates.length === 0 && configuredLocale(config) === summary.locale ? { canMakeTemplate: true as const } : {}),
    ...(message === undefined ? {} : { message }),
    ...(reply === undefined || template === undefined ? {} : { reply, template }),
    ...(caution === undefined ? {} : { caution }),
    ...(noLink === undefined ? {} : { noLink }),
  }
}

export const routes: Route[] = [
  { method: 'POST', path: '/api/runs', handler: start },
  {
    method: 'GET',
    path: '/api/runs',
    handler: ({ services }): RunInfo[] => {
      const jobs = services.jobs.list()
      return [...jobs.map((job) => told(job, services)), ...elsewhere(jobs)].sort((a, b) => b.startedAt - a.startedAt)
    },
  },
  {
    method: 'GET',
    path: '/api/runs/:id',
    handler: ({ params, query, services }): RunDetail => {
      const { id } = jobOf(services.jobs, params.id)
      const events = services.jobs.events(id, afterOf(query), EVENTS_PAGE)
      // Asked for after the events, whose reading can bring a new state.
      const files = services.jobs.pathsOf(id)
      return {
        job: told(jobOf(services.jobs, id), services),
        events: events.map(({ seq, event }) => ({ seq, event: eventForPage(event, files) })),
        more: events.length === EVENTS_PAGE,
      }
    },
  },
  { method: 'GET', path: '/api/runs/:id/files', handler: filesOf },
  { method: 'GET', path: '/api/runs/:id/reply', handler: replyOf },
  {
    method: 'GET',
    path: '/api/runs/:id/replies',
    handler: async ({ params, services }): Promise<RepliesAnswer> => ({
      replies: (await unitsOf(params.id, services)).flatMap((unit) => (unit.review === undefined ? [] : [{ unit: unit.inputs[0]!, inputs: unit.inputs, answer: buildUnitReply(unit, unit.review, new URLSearchParams(), services) }])),
    }),
  },
  {
    method: 'POST',
    path: '/api/runs/:id/control',
    handler: ({ params, body, services }): JobInfo => {
      const { id } = jobOf(services.jobs, params.id)
      const { word } = fieldsOf(body)
      if (!WORDS.includes(word)) throw new ApiError(400, 'The word must be pause, resume, stop or end.')
      services.jobs.control(id, word as ControlRequest['word'])
      return told(jobOf(services.jobs, id), services)
    },
  },
]
