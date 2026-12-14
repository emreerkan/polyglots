import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type Database from 'better-sqlite3'
import { glossaryCheckFile } from './glossary/freshness.js'
import { openJobsDb } from './jobs/db.js'
import { configDir, dbFile, jobsDbFile } from './paths.js'
import { listTemplates } from './reply/templates.js'
import { localeRulesFile } from './rules/load.js'
import { openDb } from './storage/db.js'
import { readOnly } from './storage/read-only.js'
import { loadTuiState, saveTuiState } from './tui/state.js'
import type { Locale } from './types.js'
import { localeOfWpCode } from './wporg/locales.js'

// Everything polyglots keeps for one locale, counted, so a person can see what
// a delete would take before agreeing to it, and see afterwards what it took.
// The callers (the locale commands and the picker) refuse while a run is
// going; this module only counts and deletes.

export interface LocaleDataCounts {
  locale: Locale
  glossary: number
  glossaryEdits: number
  tm: number
  consistency: number
  drafts: number
  // audit_verdict and draft_verdict together: to the person both are "what a
  // review already decided", and the split is an implementation detail.
  verdicts: number
  rulesFile: boolean
  // Reply templates are the person's own writing and are never deleted. They
  // are reported so the confirmation can say they stay.
  templates: boolean
}

// The tables each database holds per locale, by the field they are counted
// under. Every table here has a locale column, and every statement built from
// this list is scoped by it. run is absent on purpose: the stats page counts
// past runs, and a locale's history does not stop being true when its data goes.
const MAIN_TABLES = [
  ['glossary', 'glossary'],
  ['glossary_edits', 'glossaryEdits'],
  ['tm', 'tm'],
  ['consistency_cache', 'consistency'],
] as const
const JOBS_TABLES = [
  ['draft', 'drafts'],
  ['audit_verdict', 'verdicts'],
  ['draft_verdict', 'verdicts'],
] as const

type CountField = (typeof MAIN_TABLES)[number][1] | (typeof JOBS_TABLES)[number][1]
type Tables = ReadonlyArray<readonly [string, CountField]>

const zero = (locale: Locale): LocaleDataCounts => ({
  locale,
  glossary: 0,
  glossaryEdits: 0,
  tm: 0,
  consistency: 0,
  drafts: 0,
  verdicts: 0,
  rulesFile: false,
  templates: false,
})

// An old database can lack a table a newer build added (glossary_edits is
// the known case), and a read-only handle cannot migrate it in. A missing
// table holds nothing, so it counts as nothing rather than failing the whole
// count through readOnly's fallback.
const hasTable = (db: Database.Database, name: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined

// Counts per locale for every table in the list, read-only. Read-only rather
// than through openDb or openJobsDb because those migrate and create, and a
// screen asking "what is there" must not write to polyglots.db, nor bring a
// database into being that was not there. A missing or unreadable file gives
// no rows, which reads as zeros.
function groupedCounts(path: string, tables: Tables, locale?: Locale): Map<Locale, Partial<Record<CountField, number>>> {
  return readOnly(
    path,
    (db) => {
      const out = new Map<Locale, Partial<Record<CountField, number>>>()
      for (const [table, field] of tables) {
        if (!hasTable(db, table)) continue
        const rows =
          locale === undefined
            ? (db.prepare(`SELECT locale, count(*) AS n FROM ${table} GROUP BY locale`).all() as Array<{ locale: string; n: number }>)
            : (db.prepare(`SELECT ? AS locale, count(*) AS n FROM ${table} WHERE locale = ?`).all(locale, locale) as Array<{ locale: string; n: number }>)
        for (const { locale: id, n } of rows) {
          const entry = out.get(id) ?? {}
          entry[field] = (entry[field] ?? 0) + n
          out.set(id, entry)
        }
      }
      return out
    },
    new Map(),
  )
}

function counts(locale: Locale, main: Partial<Record<CountField, number>> = {}, jobs: Partial<Record<CountField, number>> = {}): LocaleDataCounts {
  return {
    ...zero(locale),
    ...main,
    ...jobs,
    rulesFile: existsSync(localeRulesFile(locale)),
    templates: listTemplates(locale).length > 0,
  }
}

export function localeDataCounts(locale: Locale): LocaleDataCounts {
  return counts(locale, groupedCounts(dbFile(), MAIN_TABLES, locale).get(locale), groupedCounts(jobsDbFile(), JOBS_TABLES, locale).get(locale))
}

/**
 * The locale ids whose rules files sit in the rules folder.
 *
 * A file is named by the WordPress code, or by the id with its slash made a
 * dash when the locale is not in the wp.org table (localeRulesFile), so the
 * name is read back both ways and kept only when localeRulesFile names the
 * same file for the id it gave. That one test drops backups (tr_TR.yaml.bak-x
 * does not end in .yaml) and anything else a person left in the folder, which
 * would otherwise list as a locale the picker could then try to delete.
 */
function rulesLocales(): Locale[] {
  let names: string[]
  try {
    names = readdirSync(join(configDir(), 'locales'))
  } catch {
    return []
  }
  const found: Locale[] = []
  for (const name of names) {
    if (!name.endsWith('.yaml')) continue
    const stem = name.slice(0, -'.yaml'.length)
    const dash = stem.lastIndexOf('-')
    const candidates = [localeOfWpCode(stem), stem, dash > 0 ? `${stem.slice(0, dash)}/${stem.slice(dash + 1)}` : undefined]
    const id = candidates.find((c): c is Locale => c !== undefined && basename(localeRulesFile(c)) === name)
    if (id !== undefined) found.push(id)
  }
  return found
}

/**
 * Every locale holding something a delete would remove, sorted by id. A
 * locale known only from a recent pick, a run row or its templates is not
 * listed: none of those is deleted, so listing it would offer a delete that
 * does nothing.
 */
export function listLocaleData(): LocaleDataCounts[] {
  const main = groupedCounts(dbFile(), MAIN_TABLES)
  const jobs = groupedCounts(jobsDbFile(), JOBS_TABLES)
  const ids = new Set<Locale>([...main.keys(), ...jobs.keys(), ...rulesLocales()])
  return [...ids]
    .sort()
    .map((id) => counts(id, main.get(id), jobs.get(id)))
    .filter((c) => c.rulesFile || c.glossary + c.glossaryEdits + c.tm + c.consistency + c.drafts + c.verdicts > 0)
}

// One transaction per database, so a failure part way through a database
// leaves it as it was. The two cannot share one: they are separate files. The
// main database goes first, and a failure in jobs.db after it leaves only
// cache rows behind, which a later remove takes.
//
// Opened with the normal openers, which migrate, because a delete is a write
// anyway and must see the schema the rest of the app writes. Only when the
// file exists, though: creating a database in order to delete from it would
// leave an empty one behind for nothing.
function deleteRows(path: string, open: (path: string) => Database.Database, tables: Tables, locale: Locale): Partial<Record<CountField, number>> {
  if (!existsSync(path)) return {}
  const db = open(path)
  try {
    return db.transaction(() => {
      const out: Partial<Record<CountField, number>> = {}
      for (const [table, field] of tables) {
        // changes counts the rows this statement deleted and not what a
        // trigger did, so tm's count is not doubled by tm_ad removing the
        // matching tm_fts rows; that trigger is what keeps the full text
        // index in step, and why tm is deleted from rather than truncated.
        const { changes } = db.prepare(`DELETE FROM ${table} WHERE locale = ?`).run(locale)
        out[field] = (out[field] ?? 0) + changes
      }
      return out
    })()
  } finally {
    db.close()
  }
}

// Written aside and renamed, as freshness.ts writes it, so a crash leaves the
// old file rather than half a new one. The file is edited as plain JSON
// rather than through its reader, so fields this build does not know about
// survive for the build that does. A file that cannot be read is left alone:
// it only times the next glossary check, and a damaged one is already ignored.
function forgetGlossaryCheck(locale: Locale): void {
  const path = glossaryCheckFile()
  let state: unknown
  try {
    state = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return
  }
  if (state === null || typeof state !== 'object' || Array.isArray(state) || !Object.hasOwn(state, locale)) return
  const rest = Object.fromEntries(Object.entries(state).filter(([key]) => key !== locale))
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(rest) + '\n')
    renameSync(tmp, path)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}

// Saved only when something changes, so a locale the app never set up does
// not rewrite tui.json.
function forgetTuiState(locale: Locale): void {
  const state = loadTuiState()
  const inWizard = Object.hasOwn(state.wizard.locales, locale)
  if (!inWizard && !state.recentLocales.includes(locale)) return
  saveTuiState({
    ...state,
    wizard: { ...state.wizard, locales: Object.fromEntries(Object.entries(state.wizard.locales).filter(([key]) => key !== locale)) },
    recentLocales: state.recentLocales.filter((id) => id !== locale),
  })
}

/**
 * Deletes what polyglots keeps for one locale and returns what it deleted.
 *
 * Kept: run rows, which the stats page counts, and templates/<locale>, the
 * person's own writing. The rules file goes, and only it: the backups an
 * editor or the person left beside it (tr_TR.yaml.bak-20261012) are theirs.
 * The translation memory goes with no copy taken; the person who asked for
 * this keeps their own backup, and the confirmation is the caller's.
 */
export function removeLocaleData(locale: Locale): LocaleDataCounts {
  const templates = listTemplates(locale).length > 0
  const main = deleteRows(dbFile(), openDb, MAIN_TABLES, locale)
  const jobs = deleteRows(jobsDbFile(), openJobsDb, JOBS_TABLES, locale)
  const rules = localeRulesFile(locale)
  const rulesFile = existsSync(rules)
  if (rulesFile) rmSync(rules)
  forgetGlossaryCheck(locale)
  forgetTuiState(locale)
  return { ...zero(locale), ...main, ...jobs, rulesFile, templates }
}
