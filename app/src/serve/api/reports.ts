import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import type Database from 'better-sqlite3'
import { PROVIDERS } from '../../agent/providers.js'
import { getRun, openJobsDb } from '../../jobs/index.js'
import { logsDir, runLogStem } from '../../logs/paths.js'
import { answerFor, claimReport, settleReport, unanswered, type ReportEnd } from '../../report/answers.js'
import { CONTACT_MAX, decodeReport, encodeReport, oneLine, REPORT_LIMIT_BYTES, reportParts, ReportTooLarge, withContact, type RedactOptions, type Report } from '../../report/build.js'
import { boundedVersion, buildFor, contactLine, deliverEncoded, findProblems, reportModel, type ReportFacts } from '../../report/offer.js'
import { problemRuns, shouldOffer, type SendResult } from '../../report/send.js'
import type { PolyglotsConfig } from '../../types.js'
import type { JobInfo, ReportPartText, ReportPreview, ReportStatus, RevealAnswer } from '../api-types.js'
import { fieldsOf } from '../fields.js'
import { reveal } from '../reveal.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'
import { SESSION_HEADER } from '../session.js'
import { jobOf } from './runs.js'

// The problem report after a run that the page started: the only thing that
// the page can have sent off this computer.
//
// The page says which run, which report and what the contact line is, and
// nothing else. The run is one that this server started, the report is one
// that this server has built and holds, and the address is reportsUrl(), which
// no request comes near. What the page shows is read back out of the bytes
// that are held, and those bytes are what goes: there is no second report that
// could differ from the one that was read.
//
// Whether there is something to report is problemRuns' and shouldOffer's to
// say, as in the terminal, and whether somebody has answered already is in
// jobs.db (src/report/answers.ts).

interface Held {
  job: string
  runIds: number[]
  body: Buffer
  cut: string[]
  // The name for the file, should it have to be saved.
  stem: string
  at: number
}

// A report can have the texts of a catalogue in it and is up to a megabyte, so
// neither many nor for long. One for each window and each change of the
// contact line is made.
const MOST_HELD = 10
const HELD_MS = 60 * 60_000

const heldBy = new WeakMap<Services, Map<string, Held>>()

function heldOf(services: Services): Map<string, Held> {
  const held = heldBy.get(services) ?? new Map<string, Held>()
  heldBy.set(services, held)
  for (const [id, { at }] of held) if (performance.now() - at >= HELD_MS) held.delete(id)
  return held
}

function hold(services: Services, one: Omit<Held, 'at'>): string {
  const held = heldOf(services)
  for (const id of held.keys()) if (held.size >= MOST_HELD) held.delete(id)
  const id = randomBytes(16).toString('base64url')
  held.set(id, { ...one, at: performance.now() })
  return id
}

/** The report with this id, when it is one of this run. */
function find(services: Services, job: JobInfo, id: unknown): Held | undefined {
  const found = typeof id === 'string' ? heldOf(services).get(id) : undefined
  return found?.job === job.id ? found : undefined
}

// Never made anew in its place: whoever has read a report has agreed to that
// one. What to do now is the page's to say, which knows whether they have.
const notHeld = () => new ApiError(410, 'polyglots does not hold this report any more. Nothing was sent.')

function existing(services: Services, job: JobInfo, id: unknown): Held {
  const found = find(services, job, id)
  if (found === undefined) throw notHeld()
  return found
}

function drop(services: Services, job: JobInfo): void {
  const held = heldOf(services)
  for (const [id, one] of held) if (one.job === job.id) held.delete(id)
}

function inDb<T>(work: (db: Database.Database) => T): T {
  const db = openJobsDb()
  try {
    return work(db)
  } finally {
    db.close()
  }
}

/**
 * The runs of the job that had a problem, answered for or not. Only those that
 * its process has written: a jobs.db that was deleted counts from 1 again, and
 * the number of an old job is that of another run then.
 */
function problemsOf(db: Database.Database, job: JobInfo): number[] {
  if (job.endedAt === undefined) return []
  const isOwn = db.prepare<[number, number], { id: number }>('SELECT id FROM run WHERE id = ? AND pid = ?')
  return problemRuns(db, job.runIds.filter((id) => isOwn.get(id, job.pid) !== undefined))
}

/** What there is to be asked about, as far as the person wants to be asked. */
function openRuns(db: Database.Database, job: JobInfo, config: PolyglotsConfig): number[] {
  const runs = unanswered(db, problemsOf(db, job))
  return shouldOffer(config, runs) ? runs : []
}

function statusOf(job: JobInfo, services: Services): ReportStatus {
  const config = readConfig(services)
  return inDb((db) => {
    const runs = openRuns(db, job, config)
    if (runs.length === 0) return answerFor(db, problemsOf(db, job)) ?? { state: 'none' }
    const { files, isDebug } = findProblems(db, runs)
    const name = config.wporgUsername.trim()
    return {
      state: 'open',
      ...(name === '' ? {} : { name }),
      files,
      ...(isDebug ? { isDebug } : {}),
    }
  })
}

/**
 * What the report says of the AI, from the record of the run: the settings can
 * have changed since. A translate has the service for its drafts there and not
 * the AI that reviewed them, so for that one the settings are the best there is.
 */
function factsOf(db: Database.Database, runId: number, job: JobInfo, { jobs }: Services, config: PolyglotsConfig): ReportFacts {
  const { command, engine, batchSize } = getRun(db, runId)!
  const [name = '', ...model] = engine.split(':')
  const isKnown = command === 'review' && (name === 'rules' || name === 'local' || (PROVIDERS as readonly string[]).includes(name))
  // How many projects a fetch had side by side is in one of its first events.
  const parallel = jobs.events(job.id, -1, 20).find(({ event }) => event.type === 'projects')?.event.parallel
  return {
    ...(isKnown ? { provider: name, ...(model.length === 0 ? {} : { model: model.join(':') }) } : { provider: config.reviewProvider, ...reportModel(config, undefined) }),
    batchSize,
    ...(typeof parallel === 'number' ? { parallel } : {}),
  }
}

/** The contact line of a request. Refused and not cut when it is too long: the person would not see what went. */
function contactOf(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > CONTACT_MAX) throw new ApiError(400, `The line for an answer can have ${CONTACT_MAX} characters.`)
  return contactLine(value)
}

/** The token of the page is in no file that a report is made of. Should it ever get into one, it must not go out. */
function redactOf({ req }: RequestContext): RedactOptions {
  const token = req.headers[SESSION_HEADER]
  return typeof token === 'string' ? { secrets: [token] } : {}
}

async function build(ctx: RequestContext, job: JobInfo, contact: string | undefined): Promise<{ report: Report; runIds: number[] }> {
  const { services } = ctx
  const config = readConfig(services)
  const { runIds, facts } = inDb((db) => {
    const runs = openRuns(db, job, config)
    if (runs.length === 0) throw new ApiError(409, 'There is nothing to report about this run, or it was answered already.')
    return { runIds: runs, facts: factsOf(db, runs[0]!, job, services, config) }
  })
  const version = (PROVIDERS as readonly string[]).includes(facts.provider)
    ? await boundedVersion(Promise.resolve().then(async () => (await services.discoverAgents()).find(({ provider }) => provider === facts.provider)?.version))
    : undefined
  return { report: inDb((db) => buildFor(db, runIds, { ...facts, ...(version === undefined ? {} : { version }) }, contact, redactOf(ctx))), runIds }
}

// A large one holds the server up while it is redacted and compressed. Two that
// are asked for at once, by two windows or by impatience, take turns, so that
// others are answered in between.
const lastBuild = new WeakMap<Services, Promise<unknown>>()

function preview(ctx: RequestContext): Promise<ReportPreview> {
  const next = (lastBuild.get(ctx.services) ?? Promise.resolve()).then(() => nextTurn()).then(() => prepare(ctx))
  lastBuild.set(ctx.services, next.catch(() => {}))
  return next
}

async function prepare(ctx: RequestContext): Promise<ReportPreview> {
  // The page went away while this one waited.
  if (ctx.res.destroyed) throw notHeld()
  const { params, body, services } = ctx
  const job = jobOf(services.jobs, params.id)
  const { contact: typed, from } = fieldsOf(body)
  const contact = contactOf(typed)
  const last = from === undefined ? undefined : existing(services, job, from)
  let encoded: { body: Buffer; cut: string[] }
  let made: { report: Report; runIds: number[] }
  try {
    made = last === undefined ? await build(ctx, job, contact) : { report: withContact(decodeReport(last.body), contact, redactOf(ctx)), runIds: last.runIds }
    encoded = encodeReport(made.report)
  } catch (err) {
    // Its own words are of the logs, for whoever reads those.
    if (err instanceof ReportTooLarge) throw new ApiError(413, 'The report of this run is larger than the 1 MB that can be sent, also without what debug mode has kept. It cannot be sent.')
    throw err
  }
  const { report, runIds } = made
  const first = report.runs[0]!.row as { id: number; startedAt: number }
  const id = hold(services, { ...encoded, job: job.id, runIds, stem: runLogStem(first.startedAt, first.id) })
  // Out of the bytes, as every part that is asked for.
  const parts = reportParts(decodeReport(encoded.body)).map(({ name, bytes }) => ({ name, bytes }))
  return { id, bytes: encoded.body.length, limit: REPORT_LIMIT_BYTES, cut: encoded.cut, parts }
}

function part({ params, services }: RequestContext): ReportPartText {
  const { body } = existing(services, jobOf(services.jobs, params.id), params.preview)
  const found = /^\d{1,6}$/.test(params.part!) ? reportParts(decodeReport(body))[Number(params.part)] : undefined
  if (found === undefined) throw new ApiError(404, 'The report has no such part.')
  return { name: found.name, text: found.text }
}

// The endpoint's words, or those of whoever stands in its place.
const ANSWER_MAX = 200
const said = (text: string): string => oneLine(text, ANSWER_MAX) ?? ''

async function send({ params, body, services }: RequestContext): Promise<ReportStatus> {
  const job = jobOf(services.jobs, params.id)
  // Before the report is looked for, which is gone once it was sent: a second
  // press is told how it stands, and not that something is missing.
  const status = statusOf(job, services)
  if (status.state !== 'open') return status
  const held = existing(services, job, fieldsOf(body).preview)
  // From here to the claim nothing waits. Whoever loses it sends nothing.
  if (!inDb((db) => claimReport(db, held.runIds, 'sending'))) {
    const now = statusOf(job, services)
    if (now.state !== 'open') return now
    // One of its runs was answered for and another was not: this report is
    // about too much, and the next is built without that run.
    drop(services, job)
    throw notHeld()
  }
  return services.busy.while(async () => {
    services.changes.tell('jobs')
    try {
      const end = await deliver(held, services)
      try {
        inDb((db) => settleReport(db, held.runIds, end))
      } catch (err) {
        // It has gone out or not all the same, and this page can still say so.
        services.onError(err instanceof Error ? err : new Error(String(err)))
      }
      return end
    } finally {
      drop(services, job)
      services.changes.tell('jobs')
    }
  })
}

async function deliver(held: Held, services: Services): Promise<ReportEnd> {
  const post = async (bytes: Buffer): Promise<SendResult> => {
    try {
      return await services.sendReport(bytes)
    } catch (err) {
      // It never throws by its own word. If it does, the report is saved.
      services.onError(err instanceof Error ? err : new Error(String(err)))
      return { ok: false, message: 'something went wrong in polyglots' }
    }
  }
  const end = await deliverEncoded(held, held.stem, post)
  const cut = end.cut
  if (end.state === 'sent') return { state: 'sent', id: said(end.id), cut }
  // The name alone. The window can be on a screen that others see.
  if (end.state === 'kept') return { state: 'kept', message: said(end.message), file: basename(end.path), cut }
  return { state: 'lost', message: said(end.message), cut }
}

function decline({ params, services }: RequestContext): ReportStatus {
  const job = jobOf(services.jobs, params.id)
  const config = readConfig(services)
  if (inDb((db) => claimReport(db, openRuns(db, job, config), 'declined'))) {
    drop(services, job)
    services.changes.tell('jobs')
  }
  return statusOf(job, services)
}

function show({ params, services }: RequestContext): Promise<RevealAnswer> {
  const status = statusOf(jobOf(services.jobs, params.id), services)
  if (status.state !== 'kept') throw new ApiError(409, 'No report of this run was saved.')
  // A name out of jobs.db, and still only ever a file of this one folder.
  const file = join(logsDir(), basename(status.file))
  if (!existsSync(file)) throw new ApiError(404, 'The saved report is not there any more. It is kept for 14 days.')
  return reveal(services, logsDir(), file)
}

export const routes: Route[] = [
  { method: 'GET', path: '/api/runs/:id/report', handler: ({ params, services }): ReportStatus => statusOf(jobOf(services.jobs, params.id), services) },
  { method: 'POST', path: '/api/runs/:id/report/preview', handler: preview },
  { method: 'GET', path: '/api/runs/:id/report/preview/:preview/:part', handler: part },
  { method: 'POST', path: '/api/runs/:id/report/send', handler: send },
  { method: 'POST', path: '/api/runs/:id/report/decline', handler: decline },
  { method: 'POST', path: '/api/runs/:id/report/reveal', handler: show },
]
