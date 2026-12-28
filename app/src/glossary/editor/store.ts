import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type Database from 'better-sqlite3'
import { glossaryEditorSettingsFile } from '../../paths.js'
import {
  countGlossaryEdits,
  discardGlossaryEdits,
  effectiveGlossary,
  glossaryStamp,
  saveGlossaryEdits,
  StaleGlossaryError,
} from '../../storage/glossary-edits.js'
import type { Locale } from '../../types.js'
import { GLOSSARY_POS, normaliseGlossaryRow } from '../csv.js'
import type { EffectiveRow, GlossaryDiff, GlossaryRow } from '../types.js'
import { createModel, problemsOf, type Problem } from './model.js'
import { readSettings, type EditorSettings } from './settings.js'

// What a request of the editor's page does to the glossary, for the two servers
// that take one: that of `polyglots glossary edit` (server.ts) and the web
// interface (src/serve/api/glossary.ts). Each has its fences, its address and
// its way to send an answer; what is read, what is refused and what is written
// is here, once, so that neither writes what the other would not.
//
// Everything here is done in one go, with no wait between a check and the
// write that it is for.

/** A refusal with the status and JSON body the page's host reads. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

// The body is checked for shape before anything acts on it: the store and the
// CSV writer take these values as they are, and a missing field would be
// written as the text "undefined" rather than refused.
export function asRow(v: unknown): GlossaryRow | undefined {
  if (!isObject(v)) return undefined
  const { term, pos, translation, notes } = v
  if (typeof term !== 'string' || typeof pos !== 'string' || typeof translation !== 'string' || typeof notes !== 'string') {
    return undefined
  }
  return { term, pos, translation, notes }
}

// Neither is ever in a term, and the prompt that the glossary goes into, and
// its CSV, are read line by line.
const NO_SPACE_CONTROL = /[^\P{Cc}\s]/gu

/**
 * A row as it is to be written, held to what the page does with a typed cell,
 * for a page that did not. Not for the row that a change begins with: that one
 * is looked for by its content, and may be older than this rule.
 */
function asWritten(v: unknown): GlossaryRow | undefined {
  const row = asRow(v)
  if (row === undefined) return undefined
  const clean = (text: string): string => text.replace(NO_SPACE_CONTROL, '')
  return normaliseGlossaryRow({ term: clean(row.term), pos: clean(row.pos), translation: clean(row.translation), notes: clean(row.notes) })
}

function asEffective(v: unknown): EffectiveRow | undefined {
  const row = asRow(v)
  if (!row || !isObject(v)) return undefined
  if (v.origin !== 'wporg' && v.origin !== 'changed' && v.origin !== 'added') return undefined
  if (v.base === undefined) return { ...row, origin: v.origin }
  const base = asRow(v.base)
  return base ? { ...row, origin: v.origin, base } : undefined
}

export function listOf<T>(v: unknown, read: (x: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: T[] = []
  for (const x of v) {
    const r = read(x)
    if (r === undefined) return undefined
    out.push(r)
  }
  return out
}

function asDiff(v: unknown): GlossaryDiff | undefined {
  if (!isObject(v)) return undefined
  const added = listOf(v.added, asWritten)
  const deleted = listOf(v.deleted, asEffective)
  const changed = listOf(v.changed, (c) => {
    if (!isObject(c)) return undefined
    const from = asEffective(c.from)
    const to = asWritten(c.to)
    return from && to ? { from, to } : undefined
  })
  return added && deleted && changed ? { added, changed, deleted } : undefined
}

export const NOT_A_SAVE = 'Not a glossary save: the request did not have the shape the editor sends.'

const PROBLEM_TEXT: Record<Problem, (r: GlossaryRow) => string> = {
  'empty-term': () => 'no term',
  'empty-translation': () => 'no translation',
  'bad-pos': (r) => `unknown part of speech "${r.pos}"`,
  duplicate: () => 'the same term, part of speech and translation as another row',
}

const rowName = (r: GlossaryRow): string => (r.term === '' ? '' : ` (${r.term})`)

/**
 * The single-row problems of what a db save would write: the added rows and
 * the new values of changed ones. Duplicates are not checked here, since they
 * need the whole effective glossary with the diff applied; the page catches
 * those. The page refuses all of these itself, so this is for a page that did
 * not, and it runs before anything is written.
 */
function diffProblemLines(diff: GlossaryDiff): string[] {
  const written = [
    ...diff.added.map((r, i) => ({ r, where: `Added row ${i + 1}` })),
    ...diff.changed.map((c, i) => ({ r: c.to, where: `Changed row ${i + 1}` })),
  ]
  const lines: string[] = []
  for (const { r, where } of written) {
    const list: Problem[] = []
    if (r.term === '') list.push('empty-term')
    if (r.translation === '') list.push('empty-translation')
    if (r.pos !== '' && !(GLOSSARY_POS as readonly string[]).includes(r.pos)) list.push('bad-pos')
    if (list.length > 0) lines.push(`${where}${rowName(r)}: ${list.map((p) => PROBLEM_TEXT[p](r)).join(', ')}`)
  }
  return lines
}

/**
 * The problems the page would show, one line per row, numbered as the rows
 * are given: from 1, so for a CSV the first row after the header. Also what
 * `glossary import` refuses with.
 */
export function problemLines(rows: GlossaryRow[]): string[] {
  // createModel numbers rows from 1 in order, so an id is a row number.
  const found = problemsOf(createModel(rows, 'csv'))
  return [...found.entries()]
    .sort(([a], [b]) => a - b)
    .map(([id, list]) => {
      const row = rows[id - 1]!
      return `Row ${id}${rowName(row)}: ${list.map((p) => PROBLEM_TEXT[p](row)).join(', ')}`
    })
}

export const FIX_FIRST = 'The glossary was not saved: fix these rows first.'

/** The glossary of a locale as the page opens it. */
export function loadDb(db: Database.Database, locale: Locale): { mode: 'db'; locale: Locale; rows: EffectiveRow[]; stamp: string; localEdits: number } {
  // One read transaction, so the stamp is the stamp of these rows: a sync
  // from another process between two separate reads would hand the page
  // new stamp, old rows, and its save would pass the freshness check.
  return db.transaction(() => ({
    mode: 'db' as const,
    locale,
    rows: effectiveGlossary(db, locale),
    stamp: glossaryStamp(db, locale),
    localEdits: countGlossaryEdits(db, locale),
  }))()
}

export function saveDb(db: Database.Database, locale: Locale, body: unknown): { stamp: string } {
  const diff = isObject(body) ? asDiff(body.diff) : undefined
  if (!diff || !isObject(body) || typeof body.stamp !== 'string') throw new Refusal(400, NOT_A_SAVE)
  const problems = diffProblemLines(diff)
  if (problems.length > 0) {
    throw new Refusal(400, FIX_FIRST, { problems })
  }
  return { stamp: saveGlossaryEdits(db, locale, diff, body.stamp) }
}

export function discardDb(db: Database.Database, locale: Locale, body: unknown): { stamp: string } {
  if (!isObject(body) || typeof body.stamp !== 'string') throw new Refusal(400, NOT_A_SAVE)
  const stamp = body.stamp
  // The same freshness check as a save: a page that has not seen a sync's
  // or another tab's edits must not discard them.
  return db.transaction(() => {
    if (stamp !== glossaryStamp(db, locale)) throw new StaleGlossaryError()
    discardGlossaryEdits(db, locale)
    return { stamp: glossaryStamp(db, locale) }
  })()
}

// Read on each request rather than once, so a second editor open on another
// locale sees a setting changed in the first on its next load.
export function loadSettings(): EditorSettings {
  try {
    return readSettings(JSON.parse(readFileSync(glossaryEditorSettingsFile(), 'utf8')))
  } catch {
    return readSettings(undefined)
  }
}

// Through readSettings first, so only known keys and values reach the disk
// whatever the body held; written aside and renamed, as tui.json is.
export function saveSettings(settings: EditorSettings): void {
  const path = glossaryEditorSettingsFile()
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 })
    renameSync(tmp, path)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}
