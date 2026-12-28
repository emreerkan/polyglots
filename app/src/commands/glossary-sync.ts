import type Database from 'better-sqlite3'
import { refuseDuringRun } from '../glossary/editor/during-run.js'
import type { GlossaryEntry, Locale } from '../types.js'
import { openDb, replaceGlossary } from '../storage/index.js'
import { countGlossaryEdits, type RemovedEdit } from '../storage/glossary-edits.js'
import { fetchGlossary, type FetchPage } from '../wporg/glossary.js'

export type { RemovedEdit } from '../storage/glossary-edits.js'

export interface SyncGlossaryOptions {
  locale: Locale
  db?: Database.Database
  fetch?: FetchPage
}

export interface SyncGlossaryResult {
  entries: number
  /** Local edits still in place after the sync. */
  kept: number
  /** Local edits the sync removed because wp.org changed what they were made against. */
  removed: RemovedEdit[]
}

/** What a sync would do, worked out without doing it. */
export interface GlossaryPreview {
  locale: Locale
  entries: GlossaryEntry[]
  /** The local edits the sync would remove. */
  wouldRemove: RemovedEdit[]
}

function withDb<T>(injected: Database.Database | undefined, run: (db: Database.Database) => T): T {
  if (injected) return run(injected)
  const db = openDb()
  try {
    return run(db)
  } finally {
    db.close()
  }
}

async function fetchEntries(opts: SyncGlossaryOptions): Promise<GlossaryEntry[]> {
  const entries = await fetchGlossary(opts.locale, opts.fetch)
  if (entries.length === 0) {
    throw new Error(`No glossary entries found for locale "${opts.locale}"; existing cache left untouched`)
  }
  return entries
}

function dryRun(db: Database.Database, locale: Locale, entries: GlossaryEntry[]): GlossaryPreview {
  db.exec('SAVEPOINT preview')
  try {
    return { locale, entries, wouldRemove: replaceGlossary(db, locale, entries) }
  } finally {
    db.exec('ROLLBACK TO preview; RELEASE preview')
  }
}

// Asked here and not before the download, which takes seconds: a run can start
// in them.
function write(db: Database.Database, preview: GlossaryPreview): SyncGlossaryResult {
  refuseDuringRun()
  const removed = replaceGlossary(db, preview.locale, preview.entries)
  return { entries: preview.entries.length, kept: countGlossaryEdits(db, preview.locale), removed }
}

/**
 * Fetches the locale's glossary and reports which local edits writing it
 * would remove, without writing it. The answer comes from running the real
 * replaceGlossary, reconcile included, inside a savepoint that is rolled back:
 * a second implementation of "which edits survive" would drift from the one
 * that decides it when the sync really runs. The rollback sits in a finally,
 * so a throw part way leaves the rows and edits as they were too.
 */
export async function previewGlossarySync(opts: SyncGlossaryOptions): Promise<GlossaryPreview> {
  const entries = await fetchEntries(opts)
  return withDb(opts.db, (db) => dryRun(db, opts.locale, entries))
}

/** Writes what a preview fetched. The edits it removes are those the preview named, unless the edits changed in between. */
export function applyGlossarySync(preview: GlossaryPreview, db?: Database.Database): SyncGlossaryResult {
  return withDb(db, (d) => write(d, preview))
}

/**
 * Fetch then write on one handle, so a sync that opens its own database opens
 * it once, and only after the fetch: the network wait must not hold a handle
 * open. It skips the dry run a preview does: replaceGlossary would run twice
 * over every row for an answer the write itself returns.
 */
export async function syncGlossary(opts: SyncGlossaryOptions): Promise<SyncGlossaryResult> {
  const entries = await fetchEntries(opts)
  return withDb(opts.db, (db) => write(db, { locale: opts.locale, entries, wouldRemove: [] }))
}

/** The sync's one-line summary, shared by the CLI and the TUI so the two say the same thing. */
export function syncedLine(result: SyncGlossaryResult, locale: Locale): string {
  const edits = result.kept === 1 ? 'local edit' : 'local edits'
  return `Synced ${result.entries} glossary entries for ${locale}; kept ${result.kept} ${edits}.`
}

/**
 * One removed edit, local version against wp.org's. A delete has no local
 * translation, so it reads as "deleted"; wp.org lists every translation the
 * term and part of speech now have. When wp.org dropped the term the list is
 * empty, and an empty list printed as is leaves the line ending on "wp.org: ",
 * which reads as output cut short; "(none)" says the term is gone. GlotPress
 * exports plenty of rows with no part of speech, and "post ()" reads as a
 * formatting slip, so an empty one is left out rather than bracketed.
 */
export function removedEditLine(r: RemovedEdit): string {
  const local = r.local?.translation ?? 'deleted'
  const name = r.pos === '' ? r.term : `${r.term} (${r.pos})`
  const wporg = r.wporg.length === 0 ? '(none)' : r.wporg.map((w) => w.translation).join(', ')
  return `removed local edit: ${name}: ${local} → wp.org: ${wporg}`
}
