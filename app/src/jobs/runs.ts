import { existsSync } from 'node:fs'
import { uptime } from 'node:os'
import Database from 'better-sqlite3'
import { jobsDbFile } from '../paths.js'
import type { Locale } from '../types.js'
import { hasColumn } from './db.js'
import { parseTally, type Clock } from './json.js'

// The first three mirror RunState in run-control.ts exactly, so the pause key
// needs no new vocabulary. `done` is the terminal state RunState has no need to
// name, because a finished run has no control left to exercise. `stopped` is
// also terminal, unlike `stopping`, which is a control state a run passes
// through on its way to either `stopped` or `done`.
// What a run row can actually say. `running` is set at the start, `done` by
// finishRun with its frozen totals, `stopped` by endRun with none.
//
// This deliberately does NOT mirror `RunState` in run-control.ts. That one is
// in-memory control state for the pause key, and nothing writes `paused` or
// `stopping` to this table: a row saying so would be a state the code cannot
// produce, which is worse than a missing one because it invites a reader to
// handle a case that never arrives. If a later feature genuinely persists a
// paused run, adding the member back is one word.
export type RunRowState = 'running' | 'done' | 'stopped'

/**
 * How a run that did not finish came to an end.
 *
 * `state` alone cannot say. It records only that a run is terminal, so a
 * deliberate stop, a thrown error and a killed process all read as `stopped`,
 * and anything counting "did not finish" counts all three as faults. Stopping
 * part way to look at the output and resuming later is ordinary use of this
 * tool, and its work is cached, so filing it beside a crash reports a workflow
 * as a problem.
 *
 * - `stopped`   the operator ended it; the work so far is cached and resumable
 * - `failed`    it threw, gave up by itself or was refused by the agent (see
 *               EndCause); what it had judged or drafted by then is cached all
 *               the same
 * - `abandoned` the process died and `reapAbandonedRuns` cleared the row later
 */
export type RunEnding = 'stopped' | 'failed' | 'abandoned'

/**
 * Why a run failed that did not throw. `breaker`: several failed batches in a
 * row. `limit`: a used quota or a rate limit of the draft engine. `provider`:
 * the check before the first batch refused, as the agent is signed out or has
 * no quota left. The last two are between the person and a service, so they are
 * nothing to report to polyglots (problemRuns).
 */
export type EndCause = 'breaker' | 'limit' | 'provider'

export interface StartRunInput {
  file: string
  // The Project-Id-Version header. Captured because a reviewed file gets moved,
  // renamed or deleted, and its path stops being a reliable name for the work.
  project?: string
  command: 'review' | 'translate'
  locale: Locale
  nplurals: number
  batchSize: number
  engine: string
  // A review of strings that are approved already, which the statistics leave
  // out (isCounted in db.ts).
  approved?: boolean
}

export interface RunTotals {
  entries: number
  flagged: number
  repaired: number
  unreviewed: number
  approvable: number
  byCategory: Record<string, number>
}

export interface RunRow extends StartRunInput {
  id: number
  state: RunRowState
  startedAt: number
  finishedAt?: number
  entries?: number
  flagged?: number
  repaired?: number
  unreviewed?: number
  approvable?: number
  byCategory?: Record<string, number>
  // Absent while running, absent when `done`, and absent on a row written
  // before the column existed, which cannot say how it ended.
  ending?: RunEnding
}

export function startRun(db: Database.Database, input: StartRunInput, now: Clock = () => Date.now()): number {
  const result = db
    .prepare(
      `INSERT INTO run (file, project, command, locale, nplurals, batch_size, engine, approved, state, pid, started_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?)`,
    )
    .run(
      input.file,
      input.project ?? null,
      input.command,
      input.locale,
      input.nplurals,
      input.batchSize,
      input.engine,
      input.approved ? 1 : null,
      process.pid,
      now(),
    )
  return Number(result.lastInsertRowid)
}

// Written once, from the same numbers the user was shown, and never
// recalculated. Not a denormalisation to be kept in sync with anything: a
// record of what was true at a moment, whose value comes precisely from not
// tracking later changes. The verdicts behind it are pruned whenever the
// glossary moves, so a live query would rewrite history.
export function finishRun(
  db: Database.Database,
  runId: number,
  totals: RunTotals,
  now: Clock = () => Date.now(),
): void {
  db.prepare(
    `UPDATE run SET state = 'done', finished_at = ?, entries = ?, flagged = ?, repaired = ?,
       unreviewed = ?, approvable = ?, by_category = ? WHERE id = ?`,
  ).run(
    now(),
    totals.entries,
    totals.flagged,
    totals.repaired,
    totals.unreviewed,
    totals.approvable,
    JSON.stringify(totals.byCategory),
    runId,
  )
}

// A run that ended without finishing. Terminal, unlike `stopping`, which is a
// control state a run passes through. It freezes no totals, since a run that did
// not look at every entry has no honest throughput or quality numbers to
// report.
//
// `ending` is required rather than defaulted because the caller is the only
// thing that knows, and a default would quietly file every crash as whatever
// the common case happened to be. That conflation is the defect this replaced.
export function endRun(
  db: Database.Database,
  runId: number,
  ending: RunEnding,
  now: Clock = () => Date.now(),
  cause?: EndCause,
): void {
  db.prepare(`UPDATE run SET state = 'stopped', ended = ?, ended_by = ?, finished_at = ? WHERE id = ?`).run(ending, cause ?? null, now(), runId)
}

const CAUSES: ReadonlySet<string> = new Set<EndCause>(['breaker', 'limit', 'provider'])

/**
 * Why a run failed, where its row says so. Apart from getRun, whose row goes
 * into a problem report as it is.
 */
export function endCause(db: Database.Database, runId: number): EndCause | undefined {
  if (!hasColumn(db, 'run', 'ended_by')) return undefined
  const cause = db.prepare<[number], { ended_by: string | null }>('SELECT ended_by FROM run WHERE id = ?').get(runId)?.ended_by ?? null
  return cause !== null && CAUSES.has(cause) ? (cause as EndCause) : undefined
}

/**
 * Ends this process's own in-flight runs as `stopped`, for an exit that cannot
 * wait for them to wind down cooperatively.
 *
 * The TUI quits with a run still going by exiting hard, because the run would
 * otherwise keep writing files with no UI. Left alone, its row stays `running`
 * until the reaper finds the pid gone and files it as `abandoned`, which
 * `stats` counts beside crashes. The person asked for this exit, and what the
 * run finished is cached for the next one, so it is a stop, said here before
 * the process goes. Scoped to the pid so a run another process owns is never
 * touched.
 */
export function stopOwnRuns(db: Database.Database, pid: number = process.pid, now: Clock = () => Date.now()): number {
  const ids = db
    .prepare<[number], { id: number }>(`SELECT id FROM run WHERE state = 'running' AND pid = ?`)
    .all(pid)
    .map((r) => r.id)
  const at = now()
  for (const id of ids) endRun(db, id, 'stopped', () => at)
  return ids.length
}

/**
 * Ends these runs of a process that was ended from outside, by whoever ended
 * it on the person's word: a process that is killed outright records nothing,
 * and the reaper would file its runs as abandoned. Only rows that still say
 * running, and only of that process, since a jobs.db that was deleted counts
 * from 1 again.
 */
export function stopRunsOf(db: Database.Database, pid: number, runIds: readonly number[]): void {
  const isGoing = db.prepare<[number, number], { id: number }>(`SELECT id FROM run WHERE id = ? AND pid = ? AND state = 'running'`)
  for (const id of runIds) if (isGoing.get(id, pid)) endRun(db, id, 'stopped')
}

interface Row {
  id: number
  file: string
  project: string | null
  command: string
  locale: string
  nplurals: number
  batch_size: number
  engine: string
  state: string
  started_at: number
  finished_at: number | null
  entries: number | null
  flagged: number | null
  repaired: number | null
  unreviewed: number | null
  approvable: number | null
  by_category: string | null
  ended: string | null
  approved: number | null
}

function optional(value: number | null): number | undefined {
  return value === null ? undefined : value
}

export function getRun(db: Database.Database, runId: number): RunRow | undefined {
  const row = db.prepare<[number], Row>('SELECT * FROM run WHERE id = ?').get(runId)
  if (!row) return undefined
  const byCategory = parseTally(row.by_category)
  return {
    id: row.id,
    file: row.file,
    ...(row.project === null ? {} : { project: row.project }),
    command: row.command as 'review' | 'translate',
    locale: row.locale as Locale,
    nplurals: row.nplurals,
    batchSize: row.batch_size,
    engine: row.engine,
    ...(row.approved ? { approved: true } : {}),
    state: row.state as RunRowState,
    startedAt: row.started_at,
    ...(row.finished_at === null ? {} : { finishedAt: row.finished_at }),
    ...(optional(row.entries) === undefined ? {} : { entries: row.entries! }),
    ...(optional(row.flagged) === undefined ? {} : { flagged: row.flagged! }),
    ...(optional(row.repaired) === undefined ? {} : { repaired: row.repaired! }),
    ...(optional(row.unreviewed) === undefined ? {} : { unreviewed: row.unreviewed! }),
    ...(optional(row.approvable) === undefined ? {} : { approvable: row.approvable! }),
    ...(byCategory === undefined ? {} : { byCategory }),
    ...(isEnding(row.ended) ? { ending: row.ended } : {}),
  }
}

const ENDINGS: ReadonlySet<string> = new Set<RunEnding>(['stopped', 'failed', 'abandoned'])

// A value this build does not know reads as absent rather than as itself: the
// alternative is handing a caller a union member that does not exist.
function isEnding(value: string | null): value is RunEnding {
  return value !== null && ENDINGS.has(value)
}

export interface LiveRun {
  id: number
  command: string
  locale: string
  file: string
  pid: number
  startedAt: number
}

// Whether the owning process still exists. `kill(pid, 0)` sends no signal; it
// only asks. EPERM means the process is there but owned by someone else, which
// still counts as alive.
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

// How far the clock and the time since the start may have drifted apart.
const BOOT_SLACK_MS = 60_000

/**
 * Whether something that began then can still go: nothing from before the
 * computer was started does, whatever process has its number by now.
 */
export const isSinceBoot = (startedAt: number): boolean => startedAt >= Date.now() - uptime() * 1000 - BOOT_SLACK_MS

/**
 * Runs that are genuinely in flight right now.
 *
 * A row saying `running` is not enough on its own: a hard kill leaves one
 * behind forever, and treating that as live would block whatever this is
 * guarding for good. The pid is what tells the two apart. A row with no pid
 * predates the column and is treated as not live, because there is nothing to
 * check it against. Nor is one from before the computer was started: after a
 * crash its pid can belong to a program that runs for weeks.
 */
export function liveRuns(db: Database.Database): LiveRun[] {
  const rows = db
    .prepare<[], { id: number; command: string; locale: string; file: string; pid: number | null; started_at: number }>(
      `SELECT id, command, locale, file, pid, started_at FROM run WHERE state = 'running'`,
    )
    .all()
  return rows
    .filter((r): r is typeof r & { pid: number } => r.pid !== null && isSinceBoot(r.started_at) && alive(r.pid))
    .map((r) => ({ id: r.id, command: r.command, locale: r.locale, file: r.file, pid: r.pid, startedAt: r.started_at }))
}

/**
 * How many runs are in flight in any process, read from the jobs database
 * file, or 'unknown' when the file is there and cannot be read.
 *
 * For the callers guarding something a run would be hurt by: a locale delete,
 * an automatic glossary sync. Only a missing file means no run, since no run
 * has then ever been recorded. A file that is locked, damaged, or older than
 * the pid column might hold a running row, and readOnly's fallback of 0 would
 * call that "none" and let the delete through under it. So any other failure
 * answers 'unknown', and each caller treats that as a run going.
 *
 * Read-only, never through openJobsDb: a look must not migrate the file under
 * a run that is writing it, nor create one that was not there.
 */
export function runningRunCount(path: string = jobsDbFile()): number | 'unknown' {
  if (!existsSync(path)) return 0
  let db: Database.Database | undefined
  try {
    db = new Database(path, { readonly: true, fileMustExist: true })
    return liveRuns(db).length
  } catch {
    return 'unknown'
  } finally {
    db?.close()
  }
}

/**
 * Whether an agent has judged anything on this installation, with whichever
 * model. A translate records its draft engine as the engine of the run, and
 * the agent that reviewed the drafts only with its verdicts. 'unknown' as
 * above, and read-only for the same reasons.
 */
export function hasRunWith(provider: string, path: string = jobsDbFile()): boolean | 'unknown' {
  if (!existsSync(path)) return false
  let db: Database.Database | undefined
  try {
    db = new Database(path, { readonly: true, fileMustExist: true })
    const is = "(engine = @provider OR substr(engine, 1, length(@provider) + 1) = @provider || ':')"
    return ['run', 'draft_verdict'].some((table) => db!.prepare(`SELECT 1 FROM ${table} WHERE ${is} LIMIT 1`).get({ provider }) !== undefined)
  } catch {
    return 'unknown'
  } finally {
    db?.close()
  }
}

/**
 * Clears run rows left at `running` by a process that no longer exists.
 *
 * `endRun` handles an ordinary stop. A `kill -9`, a crash, or a closed
 * terminal has no such path, so the row stays `running` for good. Nothing
 * breaks (`liveRuns` already declines to treat such a row as in flight, so it
 * blocks no build), but `stats` counts it under "did not finish" forever.
 *
 * The live set comes from `liveRuns` rather than from a second pid check, so
 * the two can never disagree. A reaper with its own notion of "alive" could
 * stop a run the build guard is still protecting, which is the one outcome
 * that would make this worse than the mess it cleans up.
 *
 * Errs towards leaving rows behind. A pid the operating system has since
 * recycled reads as alive and is skipped, so an abandoned row can survive a
 * pass; it is reaped the next time that pid is free. Leaving a dead row costs
 * a wrong number in `stats`. Stopping a live run costs the run.
 *
 * Assumes the database is local to this machine, which `~/.local/share` makes
 * true: a pid means nothing on the host that did not issue it.
 */
export function reapAbandonedRuns(db: Database.Database, now: Clock = () => Date.now()): number {
  const live = new Set(liveRuns(db).map((r) => r.id))
  const running = db.prepare<[], { id: number }>(`SELECT id FROM run WHERE state = 'running'`).all()
  const abandoned = running.filter((r) => !live.has(r.id)).map((r) => r.id)
  if (abandoned.length === 0) return 0

  const reap = db.transaction((ids: number[]): void => {
    // No totals, for the reason endRun gives: a run that did not reach
    // every entry has no honest numbers to report.
    const stop = db.prepare(`UPDATE run SET state = 'stopped', ended = 'abandoned', finished_at = ? WHERE id = ?`)
    const at = now()
    for (const id of ids) {
      stop.run(at, id)
    }
  })
  reap(abandoned)
  return abandoned.length
}

/**
 * One failed attempt at a batch, as kept in batch_failure. `batch` is the
 * 1-based batch the run showed; `attempt` is 1 or 2.
 */
export interface BatchFailure {
  runId: number
  batch: number
  attempt: number
  size: number
  phase: 'review' | 'drafting' | 'reviewing'
  reason: string
  ms: number
  // The attempt after which the batch was given up: its entries were left
  // unreviewed (review) or skipped (translate).
  final: boolean
  at: number
}

export function recordBatchFailure(db: Database.Database, f: BatchFailure): void {
  db.prepare(
    'INSERT INTO batch_failure (run_id, batch, attempt, size, phase, reason, ms, final, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(f.runId, f.batch, f.attempt, f.size, f.phase, f.reason, Math.round(f.ms), f.final ? 1 : 0, f.at)
}

type FailureRow = { run_id: number; batch: number; attempt: number; size: number; phase: string; reason: string; ms: number; final: number; at: number }

export function batchFailures(db: Database.Database, runId: number): BatchFailure[] {
  return db
    .prepare<[number], FailureRow>('SELECT * FROM batch_failure WHERE run_id = ? ORDER BY batch, attempt, at')
    .all(runId)
    .map((r) => ({
      runId: r.run_id,
      batch: r.batch,
      attempt: r.attempt,
      size: r.size,
      phase: r.phase as BatchFailure['phase'],
      reason: r.reason,
      ms: r.ms,
      final: r.final === 1,
      at: r.at,
    }))
}

/**
 * Marks these batches as given up for the usage limit of the AI account, for an
 * agent whose own words do not say so: only a look at what is left of it does,
 * and that comes after the failure is on record.
 */
export function markUsageLimit(db: Database.Database, runId: number, batches: readonly number[]): void {
  const mark = db.prepare('UPDATE batch_failure SET limited = 1 WHERE run_id = ? AND batch = ?')
  for (const batch of batches) mark.run(runId, batch)
}

/** The batches that are marked so. Apart from batchFailures, whose rows go into a problem report as they are. */
export function limitedBatches(db: Database.Database, runId: number): Set<number> {
  if (!hasColumn(db, 'batch_failure', 'limited')) return new Set()
  const rows = db.prepare<[number], { batch: number }>('SELECT DISTINCT batch FROM batch_failure WHERE run_id = ? AND limited = 1').all(runId)
  return new Set(rows.map(({ batch }) => batch))
}
