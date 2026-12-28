import type Database from 'better-sqlite3'
import type { Clock } from '../jobs/json.js'

// What became of the question whether to report a run, kept in jobs.db.
//
// The terminal asks at the end of its own run, where nobody can come back to
// the question. A page can be loaded again, stand in three windows and lose
// the answer to its request, and each of them would send the report once more.
// So the answer is written down BEFORE the request goes out, by a statement
// that only one can win. That makes it at most one report and not exactly one:
// when the process ends in between, nobody knows whether it arrived, and that
// is said and not tried again. A second mail to the maintainer about one run
// is worse than one that the person is told may be missing.

/** How a sending ended. */
export type ReportEnd =
  | { state: 'sent'; id: string; cut: string[] }
  // Not sent, and saved in the logs folder under this name.
  | { state: 'kept'; message: string; file: string; cut: string[] }
  | { state: 'lost'; message: string; cut: string[] }

export type ReportAnswer =
  | ReportEnd
  | { state: 'declined' }
  | { state: 'sending' }
  // It was being sent, and whoever did that never said how it ended.
  | { state: 'unknown' }

// Twice what sendReport waits for an answer. By the clock and not by a process
// id, which would have to be told from a later process with the same number.
export const SENDING_MS = 60_000

// The run is the key, which is what keeps a report from going out twice.
// state is sending, sent, kept, lost or declined, and detail the rest of it as
// JSON. Only the web interface writes here.
//
// Made with the first answer and not in openJobsDb, where the other tables
// are: opening an older jobs.db would then write to it, and fail for a file
// that can only be read, or that a run has locked for a while.
const TABLE = `CREATE TABLE IF NOT EXISTS problem_report (
  run_id INTEGER PRIMARY KEY,
  state  TEXT NOT NULL,
  detail TEXT,
  at     INTEGER NOT NULL
)`

interface Row {
  state: string
  detail: string | null
  at: number
}

const hasTable = (db: Database.Database): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'problem_report'").get() !== undefined

/** Those of the runs that have an answer. None when nobody has ever given one. */
function rowsOf(db: Database.Database, runIds: number[]): Map<number, Row> {
  const rows = new Map<number, Row>()
  if (runIds.length === 0 || !hasTable(db)) return rows
  const read = db.prepare<[number], Row>('SELECT state, detail, at FROM problem_report WHERE run_id = ?')
  for (const id of runIds) {
    const row = read.get(id)
    if (row !== undefined) rows.set(id, row)
  }
  return rows
}

/** Those of the runs that nobody has answered for. */
export function unanswered(db: Database.Database, runIds: number[]): number[] {
  const rows = rowsOf(db, runIds)
  return runIds.filter((id) => !rows.has(id))
}

/** The last answer for these runs. There is more than one only where a run was answered for apart from the others. */
export function answerFor(db: Database.Database, runIds: number[], now: Clock = () => Date.now()): ReportAnswer | undefined {
  let last: Row | undefined
  for (const row of rowsOf(db, runIds).values()) if (last === undefined || row.at >= last.at) last = row
  if (last === undefined) return undefined
  if (last.state === 'declined') return { state: 'declined' }
  if (last.state === 'sending') {
    const age = now() - last.at
    // A clock that was set back would have it go on being sent for as long.
    return { state: age >= 0 && age < SENDING_MS ? 'sending' : 'unknown' }
  }
  try {
    return { ...(JSON.parse(last.detail ?? '') as object), state: last.state } as ReportEnd
  } catch {
    // Somebody answered, and that is what counts.
    return { state: 'unknown' }
  }
}

/**
 * Answers for all of these runs, or for none when one of them has an answer
 * already. True for the one caller that may go on. Immediate, because two
 * processes that both began by reading would both find nothing.
 */
export function claimReport(db: Database.Database, runIds: number[], state: 'sending' | 'declined', now: Clock = () => Date.now()): boolean {
  const claim = db.transaction((): boolean => {
    db.exec(TABLE)
    if (runIds.length === 0 || unanswered(db, runIds).length < runIds.length) return false
    const insert = db.prepare('INSERT INTO problem_report (run_id, state, at) VALUES (?, ?, ?)')
    for (const id of runIds) insert.run(id, state, now())
    return true
  })
  return claim.immediate()
}

/** Writes down how the sending ended. Only the rows that still say sending: nothing takes back another answer. */
export function settleReport(db: Database.Database, runIds: number[], { state, ...detail }: ReportEnd): void {
  if (!hasTable(db)) return
  const update = db.prepare("UPDATE problem_report SET state = ?, detail = ? WHERE run_id = ? AND state = 'sending'")
  for (const id of runIds) update.run(state, JSON.stringify(detail), id)
}
