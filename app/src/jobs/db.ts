import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { jobsDbFile } from '../paths.js'

// Kept apart from polyglots.db on purpose. That one holds the translation
// memory, built up from TMX imports over months. This one holds run state,
// which is disposable: deleting it costs a re-review and nothing else. Sharing
// a file would mean a schema change here could corrupt the memory, and would
// mean a development build migrating a file a stable build is mid-run on.
const MIGRATIONS = `
CREATE TABLE IF NOT EXISTS run (
  id          INTEGER PRIMARY KEY,
  file        TEXT NOT NULL,
  project     TEXT,
  command     TEXT NOT NULL,
  locale      TEXT NOT NULL,
  nplurals    INTEGER NOT NULL,
  batch_size  INTEGER NOT NULL,
  engine      TEXT NOT NULL,
  state       TEXT NOT NULL,
  -- The process that owns this run. A hard kill leaves a row still claiming to
  -- be running, and without a pid there is no way to tell that from a run that
  -- is genuinely in flight.
  pid         INTEGER,
  -- How a run that did not finish came to an end: 'stopped' by the operator,
  -- 'failed' on a throw or when the run gave up, 'abandoned' when the reaper found the process gone.
  -- The state column says only that a run is terminal, which cannot tell a
  -- deliberate pause from a crash, and the stats page needs those apart. NULL
  -- on a row written before this column, and on any run still going or
  -- finished cleanly.
  ended       TEXT,
  -- Why a failed one gave up or was refused: 'breaker', 'limit' or 'provider'.
  -- NULL for a throw, and on a row written before this column, of which only
  -- the log says it.
  ended_by    TEXT,
  started_at  INTEGER NOT NULL,
  finished_at INTEGER,
  entries     INTEGER,
  flagged     INTEGER,
  repaired    INTEGER,
  unreviewed  INTEGER,
  approvable  INTEGER,
  by_category TEXT,
  -- 1 for a review of strings that are approved already. NULL for any other
  -- run, and on a row written before this column. See isCounted.
  approved    INTEGER
);

CREATE TABLE IF NOT EXISTS audit_verdict (
  src_hash    TEXT NOT NULL,
  config_hash TEXT NOT NULL,
  locale      TEXT NOT NULL,
  engine      TEXT NOT NULL,
  problem     INTEGER NOT NULL,
  reason      TEXT NOT NULL,
  categories  TEXT NOT NULL,
  fix         TEXT,
  at          INTEGER NOT NULL,
  PRIMARY KEY (src_hash, config_hash, locale, engine)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS draft (
  src_hash    TEXT NOT NULL,
  config_hash TEXT NOT NULL,
  locale      TEXT NOT NULL,
  engine      TEXT NOT NULL,
  text        TEXT NOT NULL,
  at          INTEGER NOT NULL,
  PRIMARY KEY (src_hash, config_hash, locale, engine)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS draft_verdict (
  src_hash    TEXT NOT NULL,
  draft_hash  TEXT NOT NULL,
  config_hash TEXT NOT NULL,
  locale      TEXT NOT NULL,
  engine      TEXT NOT NULL,
  text        TEXT NOT NULL,
  fuzzy       INTEGER NOT NULL,
  reason      TEXT NOT NULL,
  at          INTEGER NOT NULL,
  PRIMARY KEY (src_hash, draft_hash, config_hash, locale, engine)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS run_started ON run (started_at);

-- One row per failed attempt at a batch. The reason used to reach the screen
-- and nothing else, so a run looked at afterwards showed entries marked
-- unreviewed and no way to say why. An attempt the retry rescued is kept too:
-- it costs nothing in the output, but it is the only record of how often an
-- agent fails. final is 1 on the attempt that gave the batch up. phase says
-- which step failed: review, or drafting and reviewing in a translate. ms is
-- how long the attempt ran, which tells a timeout from an instant refusal.
-- No foreign key: a run row is never deleted, and a failure written by a run
-- that did not record itself must not throw in the middle of a batch.
CREATE TABLE IF NOT EXISTS batch_failure (
  run_id   INTEGER NOT NULL,
  batch    INTEGER NOT NULL,
  attempt  INTEGER NOT NULL,
  size     INTEGER NOT NULL,
  phase    TEXT NOT NULL,
  reason   TEXT NOT NULL,
  ms       INTEGER NOT NULL,
  final    INTEGER NOT NULL,
  -- 1 where the usage limit of the AI account is known to be why, though the
  -- reason does not say it: see markUsageLimit.
  limited  INTEGER,
  at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS batch_failure_run ON batch_failure (run_id);
`

// CREATE TABLE IF NOT EXISTS does nothing to a table that already exists, so a
// database written before a column was added needs the column adding by hand.
// Additive only: no data moves and nothing is dropped.
const ADDED: ReadonlyArray<[table: string, column: string, type: string]> = [
  ['run', 'pid', 'INTEGER'],
  ['run', 'ended', 'TEXT'],
  ['run', 'ended_by', 'TEXT'],
  ['run', 'approved', 'INTEGER'],
  ['batch_failure', 'limited', 'INTEGER'],
]

/** Whether the file has the column. One that nothing may write to can be from before it. */
export const hasColumn = (db: Database.Database, table: string, column: string): boolean =>
  (db.pragma(`table_info(${table})`) as Array<{ name: string }>).some((c) => c.name === column)

/**
 * The SQL condition for a run that the statistics count. A review of approved
 * strings is none: nobody submitted them, and the same ones are reviewed again
 * after each change to the glossary. A file without the column has no such run.
 */
export const isCounted = (db: Database.Database): string => (hasColumn(db, 'run', 'approved') ? 'approved IS NULL' : 'TRUE')

function addMissingColumns(db: Database.Database): void {
  const missing = () => ADDED.filter(([table, column]) => !hasColumn(db, table, column))
  if (missing().length === 0) return
  try {
    // Asked again under the lock: two processes that start right after an
    // update both find a column missing, and the second would add it twice.
    db.transaction(() => {
      for (const [table, column, type] of missing()) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
    }).immediate()
  } catch (error) {
    // The history in it can be read all the same.
    if ((error as { code?: string }).code?.startsWith('SQLITE_READONLY') !== true) throw error
  }
}

// Until 0.32.0 a run listed its entries in an `entry` table, in order, so that
// progress and batching could survive a restart. Nothing ever read the list
// back: a resumed run gets its work from the verdict and draft caches, keyed by
// source. So the table is no longer created or written.
//
// It is deliberately not dropped from a database that has it. A build from
// then deletes its own rows when a run ends, and a batch on such a build holds
// one connection open across all its files, so it may sit between two runs with
// nothing marked running. Dropping the table under either throws in a run that
// did nothing wrong, and an empty table costs a few pages of a disposable file.
export function openJobsDb(path: string = jobsDbFile()): Database.Database {
  mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(MIGRATIONS)
  addMissingColumns(db)
  return db
}
