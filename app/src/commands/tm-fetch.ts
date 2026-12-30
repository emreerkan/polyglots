import { createReadStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import type Database from 'better-sqlite3'
import type { DataClient } from '../data/download.js'
import { DataError, findTmEntry, type TmManifestEntry } from '../data/manifest.js'
import { visible } from '../data/visible.js'
import { dataDir, dbFile } from '../paths.js'
import { refuseDuringRun } from '../glossary/editor/during-run.js'
import { openDb } from '../storage/db.js'
import { readOnly } from '../storage/read-only.js'
import { insertTmIfAbsent } from '../storage/tm.js'
import { countAbsent, findReplaced, removeReplaced as removeRows, type Replaced } from '../storage/tm-replaced.js'
import { decodeXml, parseTmx } from '../tmx/parse.js'
import type { Locale, TmEntry } from '../types.js'
import { localeDisplayName, splitLocale } from '../wporg/locales.js'

// A sanity ceiling, not a budget: real locales are tens of MiB. The whole
// decompressed file is held in memory to be parsed, so an entry claiming more
// is refused before anything is downloaded rather than trusted to be honest.
const TM_CEILING = 200 * 1024 * 1024

// The rows per transaction, so a review writing to the same database waits
// for one chunk at most (see insertTmIfAbsent).
const CHUNK = 5000

// What a unit without any x-project is filed under. Every row the vault adds
// then has a project, so a person can still tell them from their own.
const VAULT_PROJECT = 'polyglots-data'

export interface TmFetchPlan {
  locale: Locale
  entry: TmManifestEntry
  existing: number
  summary: string[]
}

export type TmFetchProgress = { phase: 'downloading' } | { phase: 'importing'; done: number; total: number }

export interface TmFetchResult {
  units: number
  added: number
  present: number
  projects: number
  ms: number
  /** What the memory still has of older builds. Absent when the manifest cannot say which those were. */
  replaced?: Replaced
}

/** What a refresh would do, before anything is written. */
export interface TmRefreshPreview {
  plan: TmFetchPlan
  entries: TmEntry[]
  added: number
  /** Absent when the manifest has no list of builds, so nothing can be told from the person's own. */
  replaced?: Replaced
}

const plural = (n: number, word: string): string => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`

// Binary units, since the ceiling above is stated in MiB and the two should
// read alike when someone compares them.
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${bytes} B`
}

/**
 * Every check that can be made before downloading, and the summary the person
 * answers the question on; nothing is downloaded or written. The order is the
 * spec's: the manifest and its entry first, then the ceiling, so a locale the
 * vault does not have or an absurd size is refused without a byte fetched.
 *
 * The count of rows already held is read through a read-only handle when no
 * database is given: the plan only looks, and openDb runs migrations, which
 * is a write to the one file polyglots cannot regenerate.
 */
export async function planTmFetch(locale: Locale, client: DataClient, db?: Database.Database, opts: { refresh?: boolean } = {}): Promise<TmFetchPlan> {
  const manifest = await client.manifest()
  const entry = findTmEntry(manifest, locale)
  if (entry.bytesUncompressed > TM_CEILING) {
    throw new DataError(`The polyglots-data memory for ${locale} claims more than 200 MiB; refusing it.`)
  }
  const countRows = (d: Database.Database): number =>
    (d.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM tm WHERE locale = ?').get(locale) as { n: number }).n
  const existing = db ? countRows(db) : readOnly(dbFile(), countRows, 0)

  const stale = entry.projects.flatMap((p) => (p.stale === undefined ? [] : [p.stale])).sort()
  // Any other kind, including one the producer adds later, is normal here, as
  // it is for the x-weight it would come with.
  const longText = entry.projects.filter((p) => p.kind === 'long-text').length
  // built and stale are checked only as strings, and this summary reaches the
  // same terminal and TUI panel as rules fetch's, so it is escaped the same way.
  const summary = visible([
    `${localeDisplayName(locale)} (${locale}): ${plural(entry.units, 'string')}, ${formatBytes(entry.bytes)} download, built ${entry.built.slice(0, 10)}`,
    `${plural(entry.projects.length, 'project')}${stale.length > 0 ? `, ${stale.length} not refreshed in this build (oldest ${stale[0]!.slice(0, 10)})` : ''}`,
    ...(longText > 0
      ? [`${plural(longText, 'long-text project')} (readmes, release notes); ${longText === 1 ? 'its' : 'their'} strings rank below the rest.`]
      : []),
    existing > 0
      ? `You already have ${plural(existing, 'string')} for ${locale}.${opts.refresh ? '' : ' This adds what is new; it never changes or deletes your rows.'}`
      : `Your memory has no ${locale} strings yet.`,
  ])
  return { locale, entry, existing, summary }
}

/**
 * Downloads, verifies, decompresses and imports the plan's entry, insert-only.
 *
 * The download lands in the data directory, verified against the manifest's
 * size and sha512 as it streams; the gunzip that follows has its own hard
 * stop at the size the manifest claims, because a verified hash says the file
 * is the one published, not that it is small once inflated. Nothing touches
 * the database until the whole file has parsed, so every refusal leaves the
 * memory exactly as it was, and the temp file is removed on every path.
 */
export async function runTmFetch(
  plan: TmFetchPlan,
  client: DataClient,
  // A listener may give a promise, which is waited for. The import itself never
  // lets go of the thread, so without that a server could neither send the
  // progress it is told of nor answer anybody else until the last row is in.
  // The signal ends it before the next chunk is written, and throws its reason:
  // what is in by then stays, and another fetch adds the rest.
  opts: { db?: Database.Database; onProgress?: (e: TmFetchProgress) => unknown; signal?: AbortSignal } = {},
): Promise<TmFetchResult> {
  const started = Date.now()
  const rows = await loadBuild(plan, client, opts)
  return withDb(opts.db, async (db) => {
    const added = await importRows(db, plan, rows, opts)
    const replaced = replacedBy(db, plan, rows)
    return {
      units: rows.length, added, present: rows.length - added, projects: plan.entry.projects.length, ms: Date.now() - started,
      ...(replaced === undefined ? {} : { replaced }),
    }
  })
}

type LoadOptions = Pick<NonNullable<Parameters<typeof runTmFetch>[2]>, 'onProgress' | 'signal'>

async function withDb<T>(given: Database.Database | undefined, use: (db: Database.Database) => T | Promise<T>): Promise<T> {
  const db = given ?? openDb()
  try {
    return await use(db)
  } finally {
    if (given === undefined) db.close()
  }
}

function replacedBy(db: Database.Database, { entry, locale }: TmFetchPlan, rows: readonly TmEntry[]): Replaced | undefined {
  if (entry.builds === undefined) return undefined
  // The rows without a project are filed under a name that is none.
  const projects = new Set([VAULT_PROJECT, ...entry.projects.map((p) => p.path)])
  return findReplaced(db, { locale, builds: [...entry.builds, entry.built], projects }, rows)
}

/**
 * `tm fetch --refresh` up to its question: the build is downloaded, and nothing
 * is written. The number of rows that go is known only with the file at hand,
 * and a question without it would ask for a yes to anything.
 *
 * Refused while a run goes, before the download and again before the write: the
 * agent looks strings up in the memory all through a run (tm_lookup). A plain
 * fetch is not, since a row more changes no answer that was given.
 */
export async function previewTmRefresh(plan: TmFetchPlan, client: DataClient, opts: { db?: Database.Database } & LoadOptions = {}): Promise<TmRefreshPreview> {
  refuseDuringRun('translation memory')
  const entries = await loadBuild(plan, client, opts)
  return withDb(opts.db, (db) => {
    const replaced = replacedBy(db, plan, entries)
    return { plan, entries, added: countAbsent(db, entries), ...(replaced === undefined ? {} : { replaced }) }
  })
}

/** Removes first: a refresh that is ended part way then lacks rows that the next fetch adds, and has no wrong ones left. */
export async function applyTmRefresh(preview: TmRefreshPreview, opts: { db?: Database.Database } & LoadOptions = {}): Promise<{ added: number; removed: number }> {
  return withDb(opts.db, async (db) => {
    refuseDuringRun('translation memory')
    const removed = preview.replaced === undefined ? 0 : removeRows(db, preview.replaced)
    return { removed, added: await importRows(db, preview.plan, preview.entries, opts) }
  })
}

/** Removes what a fetch has found to be replaced, for a screen that offers it afterwards. */
export async function removeReplaced(replaced: Replaced, db?: Database.Database): Promise<number> {
  return withDb(db, (d) => {
    refuseDuringRun('translation memory')
    return removeRows(d, replaced)
  })
}

const strings = (n: number): string => plural(n, 'string')

/** Which rows stay and why, with the projects by name. Those are the manifest's words of an older day, so they are escaped as the summary is. */
export function keptLine({ kept }: Replaced): string | undefined {
  if (kept.length === 0) return undefined
  const total = kept.reduce((n, { count }) => n + count, 0)
  const named = kept.slice(0, 5).map(({ project, count }) => `${project} (${count.toLocaleString('en-US')})`)
  const more = kept.length > 5 ? `, and ${plural(kept.length - 5, 'more project')}` : ''
  return visible([`${strings(total)} stay${total === 1 ? 's' : ''}, because this build does not have ${total === 1 ? 'its' : 'their'} project: ${named.join(', ')}${more}.`])[0]
}

/** What a refresh would do, in the lines above its question. */
export function refreshLines({ added, replaced }: TmRefreshPreview): string[] {
  if (replaced === undefined) return [`New: ${strings(added)}.`, 'This build has no list of the earlier ones, so nothing can be removed.']
  const kept = keptLine(replaced)
  return [
    `New: ${strings(added)}. To remove: ${strings(replaced.rows.length)} that polyglots-data does not have any more.`,
    ...(kept === undefined ? [] : [kept]),
    'Your own strings stay as they are.',
  ]
}

/** Downloads the plan's file and reads it, with nothing written to the memory. */
async function loadBuild(plan: TmFetchPlan, client: DataClient, opts: LoadOptions): Promise<TmEntry[]> {
  const { entry, locale } = plan
  await opts.onProgress?.({ phase: 'downloading' })
  const temp = await client.download(entry.url, { maxBytes: entry.bytes, sha512: entry.sha512, dir: dataDir() })
  let xml: Buffer
  try {
    opts.signal?.throwIfAborted()
    xml = await gunzipCapped(temp, entry.bytesUncompressed)
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }

  // The target <tuv> is found by the language the file writes, and the row
  // is filed under the slug, where every reader looks for it. They are not
  // the same string. The slug is a translate.wordpress.org label, and for
  // Burmese (mya), Valencian (ca-val), Breton (bre/br) and a few others it
  // is not even a prefix of the xml:lang the vault writes (my-MM,
  // ca-valencia), so matching by the slug found no target, imported nothing
  // and still exited 0. The vault writes the WP code without its set, since
  // a TMX cannot name one (nl-NL for nl_NL_formal), and that is rebuilt here
  // from the code the manifest names, which findTmEntry has already checked
  // against the slug.
  const rows = parseTmx(decodeXml(xml), { targetLocale: targetLang(entry.locale, locale) }).map((e) => ({
    ...e,
    locale,
    project: e.project || VAULT_PROJECT,
  }))
  // An entry that promises units and yields none is a file this client cannot
  // read the way the producer wrote it, not an empty memory; saying "0 new
  // strings" would read as success.
  if (entry.units > 0 && rows.length === 0) {
    throw new DataError(`The polyglots-data memory for ${locale} has no ${entry.locale} units; nothing was imported.`)
  }

  return rows
}

async function importRows(db: Database.Database, { entry }: TmFetchPlan, rows: TmEntry[], opts: LoadOptions): Promise<number> {
  let added = 0
  // Sliced here rather than inside insertTmIfAbsent so progress can be
  // reported per chunk; each slice is still one transaction.
  for (let i = 0; i < rows.length; i += CHUNK) {
    opts.signal?.throwIfAborted()
    const slice = rows.slice(i, i + CHUNK)
    added += insertTmIfAbsent(db, slice, entry.built, CHUNK).added
    await opts.onProgress?.({ phase: 'importing', done: i + slice.length, total: rows.length })
  }
  return added
}

// The producer's rule for the target's xml:lang (contract point 4): the WP
// code with the set suffix taken off, nl_NL_formal as nl-NL. parseTmx
// normalises case and separators, so only the suffix needs handling here.
function targetLang(code: string, locale: Locale): string {
  const { set } = splitLocale(locale)
  const suffix = `_${set}`
  return set !== 'default' && code.toLowerCase().endsWith(suffix.toLowerCase()) ? code.slice(0, -suffix.length) : code
}

async function gunzipCapped(path: string, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  try {
    await pipeline(createReadStream(path), createGunzip(), async (source: AsyncIterable<Buffer>) => {
      for await (const chunk of source) {
        total += chunk.length
        if (total > limit) throw new DataError('The polyglots-data memory is larger than the manifest says; nothing was imported.')
        chunks.push(chunk)
      }
    })
  } catch (err) {
    if (err instanceof DataError) throw err
    throw new DataError(`The polyglots-data memory is not a valid gzip file (${(err as Error).message}); nothing was imported.`)
  }
  return Buffer.concat(chunks)
}
