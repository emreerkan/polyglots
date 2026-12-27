import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { renderReply } from '../../cli/templates.js'
import { liveRuns } from '../../jobs/runs.js'
import { jobsDbFile } from '../../paths.js'
import { chooseTemplate, listTemplates, normaliseRequester, replyCaution } from '../../reply/templates.js'
import { buildReport } from '../../review/message.js'
import { readOnly } from '../../storage/read-only.js'
import type { ReviewSummary } from '../../types.js'
import type { ControlRequest, ElsewhereRun, FileInfo, JobInfo, ReplyAnswer, RunDetail, RunInfo } from '../api-types.js'
import type { JobManager } from '../jobs.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import type { Services } from '../services.js'
import { runKinds } from './run-kinds/index.js'

/** How many events are read at a time. A long run has many thousands, and reading them all at once holds up every other request. */
export const EVENTS_PAGE = 500

const WORDS: readonly unknown[] = ['pause', 'resume', 'stop'] satisfies Array<ControlRequest['word']>

export function jobOf(jobs: JobManager, id: string | undefined): JobInfo {
  const job = jobs.list().find((one) => one.id === id)
  if (job === undefined) throw new ApiError(404, 'No such run.')
  return job
}

/** The number of the last event a page has, or undefined when it has none. */
export function afterOf(query: URLSearchParams): number | undefined {
  const after = query.get('after')
  if (after === null) return undefined
  if (!/^\d{1,15}$/.test(after)) throw new ApiError(400, 'after must be the number of an event.')
  return Number(after)
}

const fieldsOf = (body: unknown): Record<string, unknown> => (typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {})

function start({ body, services }: RequestContext): JobInfo {
  const fields = fieldsOf(body)
  const kind = fields.kind
  // By the registry's own keys: `constructor` is a name every object has.
  if (typeof kind !== 'string' || !Object.hasOwn(runKinds, kind)) throw new ApiError(400, 'There is no such kind of run.')
  const { args, title } = runKinds[kind as keyof typeof runKinds](fields, services)
  return services.jobs.start(kind as keyof typeof runKinds, args, title)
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

/** The summaries a run ended with, one for each file that it finished, and whether it was given several. */
async function resultsOf(jobs: JobManager, id: string): Promise<{ summaries: Array<Record<string, unknown>>; several: boolean }> {
  const summaries: Array<Record<string, unknown>> = []
  let several = false
  let after = -1
  for (;;) {
    const page = jobs.events(id, after, EVENTS_PAGE)
    for (const { seq, event } of page) {
      after = seq
      if (event.type === 'done') summaries.push(fieldsOf(event.summary))
      // Only a run over several files says which one an event is about.
      if ('item' in event) several = true
    }
    if (page.length < EVENTS_PAGE) return { summaries, several: several || summaries.length > 1 }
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
    } catch {
      // Deleted since, or left in a folder that is no longer the working one.
    }
  }
  return files
}

/** The reply to the requester, from the same functions as the terminal app's and the command line's. */
async function replyOf({ params, query, services }: RequestContext): Promise<ReplyAnswer> {
  const job = jobOf(services.jobs, params.id)
  const { summaries, several } = await resultsOf(services.jobs, job.id)
  if (several) throw new ApiError(409, 'This run is over several files. Their replies are not in the web interface yet.')
  const [found] = summaries
  if (found === undefined) {
    throw new ApiError(409, job.endedAt === undefined ? 'The run has no result yet.' : 'The run ended without a result, so there is no reply.')
  }
  if (!('reviewed' in found)) throw new ApiError(409, 'Only a review has a reply.')
  return buildReply(found as unknown as ReviewSummary, query, services)
}

function buildReply(summary: ReviewSummary, query: URLSearchParams, services: Services): ReplyAnswer {
  const { wporgUsername } = services.loadConfig()
  const templates = listTemplates(summary.locale)
  // Empty is none: a page can send a field nobody filled in.
  const wanted = query.get('template') || undefined
  const template = chooseTemplate(templates, wanted)
  if (template === undefined && wanted !== undefined) throw new ApiError(404, 'There is no such reply template.')
  const message = buildReport(summary, wporgUsername)
  const reply =
    template === undefined
      ? undefined
      : renderReply(
          { locale: summary.locale, name: template, summary, wporgUsername, requester: normaliseRequester(query.get('requester') ?? undefined) },
          (file) => readFileSync(file, 'utf8'),
        )
  // About the verdict in the reply, so with no reply there is none.
  const caution = reply === undefined ? undefined : replyCaution(summary)
  return {
    templates,
    ...(message === undefined ? {} : { message }),
    ...(reply === undefined || template === undefined ? {} : { reply, template }),
    ...(caution === undefined ? {} : { caution }),
  }
}

export const routes: Route[] = [
  { method: 'POST', path: '/api/runs', handler: start },
  {
    method: 'GET',
    path: '/api/runs',
    handler: ({ services }): RunInfo[] => {
      const jobs = services.jobs.list()
      return [...jobs, ...elsewhere(jobs)].sort((a, b) => b.startedAt - a.startedAt)
    },
  },
  {
    method: 'GET',
    path: '/api/runs/:id',
    handler: ({ params, query, services }): RunDetail => {
      const { id } = jobOf(services.jobs, params.id)
      const events = services.jobs.events(id, afterOf(query), EVENTS_PAGE)
      // Asked for after the events, whose reading can bring a new state.
      return { job: jobOf(services.jobs, id), events, more: events.length === EVENTS_PAGE }
    },
  },
  { method: 'GET', path: '/api/runs/:id/files', handler: filesOf },
  { method: 'GET', path: '/api/runs/:id/reply', handler: replyOf },
  {
    method: 'POST',
    path: '/api/runs/:id/control',
    handler: ({ params, body, services }): JobInfo => {
      const { id } = jobOf(services.jobs, params.id)
      const { word } = fieldsOf(body)
      if (!WORDS.includes(word)) throw new ApiError(400, 'The word must be pause, resume or stop.')
      services.jobs.control(id, word as ControlRequest['word'])
      return jobOf(services.jobs, id)
    },
  },
]
