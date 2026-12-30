import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyTmRefresh, planTmFetch, previewTmRefresh, refreshLines, removeReplaced, runTmFetch, type TmFetchProgress } from '../../src/commands/tm-fetch.js'
import { dataClient } from '../../src/data/download.js'
import { DataError } from '../../src/data/manifest.js'
import { dataDir, dbFile } from '../../src/paths.js'
import { openJobsDb } from '../../src/jobs/db.js'
import { startRun } from '../../src/jobs/runs.js'
import { openDb } from '../../src/storage/db.js'
import { insertTmIfAbsent, upsertTm } from '../../src/storage/tm.js'
import { bytes, serve, type TestServer } from '../data/server.js'

const fixtureDir = fileURLToPath(new URL('../fixtures/data/', import.meta.url))
const sha512 = (b: Buffer) => createHash('sha512').update(b).digest('hex')

let home: string
let server: TestServer | undefined
let db: Database.Database

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'polyglots-tm-fetch-'))
  vi.stubEnv('POLYGLOTS_HOME', home)
  db = openDb(dbFile())
})

afterEach(async () => {
  db.close()
  await server?.close()
  server = undefined
  vi.unstubAllEnvs()
  await rm(home, { recursive: true, force: true })
})

// The fixture manifest's tr entry, its url pointed at the local server and
// `patch` laid over it, so each refusal is one field from the happy path.
async function publish(patch: Record<string, unknown> = {}, gz?: Buffer) {
  const index = JSON.parse(await readFile(join(fixtureDir, 'index.json'), 'utf8')) as { tm: Record<string, unknown>[] }
  const body = gz ?? (await readFile(join(fixtureDir, 'tr_TR.tmx.gz')))
  const file = '/2026-10-16/tr_TR.tmx.gz'
  server = await serve({
    '/index.json': (req, res) => {
      const entry = { ...index.tm[0], url: server!.url(file), ...patch }
      bytes(JSON.stringify({ ...index, tm: [entry] }))(req, res)
    },
    [file]: (req, res) => bytes(body)(req, res),
  })
  vi.stubEnv('POLYGLOTS_DATA_URL', server.url('/index.json'))
}

// A served TMX of the caller's own units, with a manifest entry that
// describes it truthfully.
async function publishTmx(units: string, patch: Record<string, unknown> = {}) {
  const xml = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><tmx version="1.4"><header srclang="en"/><body>${units}</body></tmx>`)
  const gz = gzipSync(xml)
  await publish({ bytes: gz.length, bytesUncompressed: xml.length, sha512: sha512(gz), units: 2, ...patch }, gz)
}

const count = (where = '1 = 1') => (db.prepare(`SELECT COUNT(*) n FROM tm WHERE ${where}`).get() as { n: number }).n
const leftovers = async () => (await readdir(dataDir())).filter((name) => name.startsWith('.polyglots-data-'))

describe('tm fetch', () => {
  it('imports under the slug, never the WP code', async () => {
    await publish()
    const r = await runTmFetch(await planTmFetch('tr', dataClient, db), dataClient, { db })
    expect(r.units).toBe(1002)
    expect(r.added).toBe(1002)
    expect(r.present).toBe(0)
    expect(r.projects).toBe(4)
    expect(db.prepare("SELECT COUNT(*) n FROM tm WHERE locale='tr'").get()).toEqual({ n: r.added })
    expect(db.prepare("SELECT COUNT(*) n FROM tm WHERE locale='tr-tr' OR locale='tr_TR'").get()).toEqual({ n: 0 })
    expect(count("context = 'theme'")).toBeGreaterThan(0)
    expect(await leftovers()).toEqual([])
  })

  it('takes the first x-project, and gives a unit without one the project polyglots-data', async () => {
    await publishTmx(
      '<tu><tuv xml:lang="en"><seg>Bare</seg></tuv><tuv xml:lang="tr-TR"><seg>Çıplak</seg></tuv></tu>' +
        '<tu><prop type="x-project">wp/dev</prop><prop type="x-project">woo</prop><tuv xml:lang="en"><seg>Two</seg></tuv><tuv xml:lang="tr-TR"><seg>İki</seg></tuv></tu>',
    )
    await runTmFetch(await planTmFetch('tr', dataClient, db), dataClient, { db })
    expect(db.prepare('SELECT source, project FROM tm ORDER BY source').all()).toEqual([
      { source: 'Bare', project: 'polyglots-data' },
      { source: 'Two', project: 'wp/dev' },
    ])
  })

  // The slug is a label, not a language tag: Burmese is mya, Valencian
  // ca-val, and neither prefixes the xml:lang the vault writes (my-MM,
  // ca-valencia). The target is found by the WP code the manifest names.
  it.each([
    ['mya', 'my_MM', 'my-MM'],
    ['ca-val', 'ca_valencia', 'ca-valencia'],
  ])('finds the target of %s by its WP code, and files it under the slug', async (slug, wp, lang) => {
    await publishTmx(`<tu><tuv xml:lang="en"><seg>Save</seg></tuv><tuv xml:lang="${lang}"><seg>T</seg></tuv></tu>`, { slug, locale: wp, units: 1 })
    const r = await runTmFetch(await planTmFetch(slug, dataClient, db), dataClient, { db })
    expect(r.added).toBe(1)
    expect(db.prepare('SELECT source, target, locale FROM tm').all()).toEqual([{ source: 'Save', target: 'T', locale: slug }])
  })

  // A TMX cannot name a set, so nl_NL_formal is written as nl-NL; the set
  // suffix has to come off the WP code before it is compared.
  it('finds the target of a set locale by its WP code without the set', async () => {
    await publishTmx('<tu><tuv xml:lang="en"><seg>Save</seg></tuv><tuv xml:lang="nl-NL"><seg>Opslaan</seg></tuv></tu>', {
      slug: 'nl/formal',
      locale: 'nl_NL_formal',
      units: 1,
    })
    const r = await runTmFetch(await planTmFetch('nl/formal', dataClient, db), dataClient, { db })
    expect(r.added).toBe(1)
    expect(db.prepare('SELECT locale FROM tm').all()).toEqual([{ locale: 'nl/formal' }])
  })

  it('refuses a file with no units in the locale, rather than reporting nothing imported', async () => {
    await publishTmx('<tu><tuv xml:lang="en"><seg>Save</seg></tuv><tuv xml:lang="de-DE"><seg>Speichern</seg></tuv></tu>', { units: 1 })
    upsertTm(db, [{ source: 'Save', target: 'Kaydet', locale: 'tr' }])
    const before = db.prepare('SELECT * FROM tm').all()
    const attempt = planTmFetch('tr', dataClient, db).then((plan) => runTmFetch(plan, dataClient, { db }))
    await expect(attempt).rejects.toThrow(DataError)
    await expect(attempt).rejects.toThrow('has no tr_TR units')
    expect(db.prepare('SELECT * FROM tm').all()).toEqual(before)
    expect(await leftovers()).toEqual([])
  })

  it('adds nothing on a second fetch', async () => {
    await publish()
    const r1 = await runTmFetch(await planTmFetch('tr', dataClient, db), dataClient, { db })
    const r2 = await runTmFetch(await planTmFetch('tr', dataClient, db), dataClient, { db })
    expect(r2.added).toBe(0)
    expect(r2.present).toBe(r1.units)
    expect(count()).toBe(r1.added)
  })

  it('stamps new rows with the build time, and leaves a user row as it was', async () => {
    await publish()
    upsertTm(db, [{ source: '#%d', target: '#%d', locale: 'tr', project: 'mine' }])
    const mine = db.prepare("SELECT project, updated_at FROM tm WHERE source = '#%d'").get()
    const plan = await planTmFetch('tr', dataClient, db)
    const r = await runTmFetch(plan, dataClient, { db })
    expect(r.present).toBe(1)
    expect(db.prepare("SELECT project, updated_at FROM tm WHERE source = '#%d'").get()).toEqual(mine)
    expect(db.prepare("SELECT DISTINCT updated_at FROM tm WHERE project != 'mine'").all()).toEqual([{ updated_at: plan.entry.built }])
  })

  it('reports downloading, then importing chunk by chunk', async () => {
    await publish()
    const events: TmFetchProgress[] = []
    await runTmFetch(await planTmFetch('tr', dataClient, db), dataClient, { db, onProgress: (e) => events.push(e) })
    expect(events[0]).toEqual({ phase: 'downloading' })
    expect(events.at(-1)).toEqual({ phase: 'importing', done: 1002, total: 1002 })
  })

  it.each([
    ['ceiling', { bytesUncompressed: 300 * 1024 * 1024 }, 'more than 200 MiB'],
    ['download size', { bytes: 100 }, 'larger than'],
    ['hash', { sha512: '0'.repeat(128) }, 'does not match the sha512'],
    ['gunzip size', { bytesUncompressed: 1000 }, 'larger than the manifest says'],
    ['manifest schema', { __schema: 2 }, 'the polyglots-data manifest is schema 2'],
    ['missing entry', { slug: 'de', locale: 'de_DE' }, 'No polyglots-data entry for tr'],
  ])('refuses on %s, database unchanged, no temp file', async (_name, patch, message) => {
    if ('__schema' in patch) {
      server = await serve({ '/index.json': bytes(JSON.stringify({ schema: 2, generated: 'x', tm: [], rules: [] })) })
      vi.stubEnv('POLYGLOTS_DATA_URL', server.url('/index.json'))
    } else {
      await publish(patch)
    }
    upsertTm(db, [{ source: 'Save', target: 'Kaydet', locale: 'tr' }])
    const before = db.prepare('SELECT * FROM tm').all()
    const attempt = planTmFetch('tr', dataClient, db).then((plan) => runTmFetch(plan, dataClient, { db }))
    await expect(attempt).rejects.toThrow(DataError)
    await expect(attempt).rejects.toThrow(message)
    expect(db.prepare('SELECT * FROM tm').all()).toEqual(before)
    expect(await leftovers().catch(() => [])).toEqual([])
  })

  // The web interface's server does its other work in that time.
  it('waits for a listener that answers with a promise before the next chunk', async () => {
    const units = Array.from({ length: 5001 }, (_, i) => `<tu><tuv xml:lang="en"><seg>S${i}</seg></tuv><tuv xml:lang="tr-TR"><seg>K${i}</seg></tuv></tu>`)
    await publishTmx(units.join(''), { units: 5001 })
    const held: number[] = []
    await runTmFetch(await planTmFetch('tr', dataClient, db), dataClient, {
      db,
      onProgress: async (e) => {
        await new Promise((resolve) => setImmediate(resolve))
        // Read after the wait: the next chunk would be in by then.
        held.push(count())
        expect(e.phase === 'importing' ? e.done : 0).toBe(count())
      },
    })
    expect(held).toEqual([0, 5000, 5001])
  })

  it('writes nothing once it was stopped during the download, and no further chunk after a stop between two', async () => {
    const units = (n: number) => Array.from({ length: n }, (_, i) => `<tu><tuv xml:lang="en"><seg>Save ${i}</seg></tuv><tuv xml:lang="tr-TR"><seg>Kaydet ${i}</seg></tuv></tu>`).join('')
    await publishTmx(units(6000), { units: 6000 })
    const plan = await planTmFetch('tr', dataClient, db)
    const count = () => (db.prepare('SELECT COUNT(*) AS n FROM tm').get() as { n: number }).n
    const early = new AbortController()
    const client = { ...dataClient, download: async (...given: Parameters<typeof dataClient.download>) => { const path = await dataClient.download(...given); early.abort(); return path } }
    await expect(runTmFetch(plan, client, { db, signal: early.signal })).rejects.toThrow(/abort/i)
    expect(count()).toBe(0)
    expect((await readdir(dataDir())).filter((name) => name.startsWith('.'))).toEqual([])
    const late = new AbortController()
    await expect(runTmFetch(plan, dataClient, { db, signal: late.signal, onProgress: (now) => { if (now.phase === 'importing') late.abort() } })).rejects.toThrow(/abort/i)
    expect(count()).toBe(5000)
  })

  it('says how many strings the memory already holds', async () => {
    await publish()
    upsertTm(db, [{ source: 'Save', target: 'Kaydet', locale: 'tr' }])
    const plan = await planTmFetch('tr', dataClient, db)
    expect(plan.summary.join('\n')).toContain('You already have 1 string for tr')
    expect(plan.summary.join('\n')).toContain('never changes or deletes your rows')
  })

  it('reads the count from the database file when no handle is given', async () => {
    await publish()
    upsertTm(db, [{ source: 'Save', target: 'Kaydet', locale: 'tr' }])
    expect((await planTmFetch('tr', dataClient)).existing).toBe(1)
  })

  it('summarises the entry before anything is downloaded', async () => {
    await publish()
    const plan = await planTmFetch('tr', dataClient, db)
    expect(plan.summary).toEqual([
      'Turkish (tr): 1,002 strings, 26.5 KiB download, built 2026-10-16',
      '4 projects, 1 not refreshed in this build (oldest 2026-10-09)',
      '1 long-text project (readmes, release notes); its strings rank below the rest.',
      'Your memory has no tr strings yet.',
    ])
    expect(server!.requests.map((r) => r.path)).toEqual(['/index.json'])
  })

  // polyglots-data marks a unit low only when every project it came from is
  // long text. The fixture's two units shared by debug-bar's dev and readme
  // projects came from a project that is not, so they keep normal weight.
  it('imports 60 low rows from the fixture', async () => {
    await publish()
    await runTmFetch(await planTmFetch('tr', dataClient, db), dataClient, { db })
    expect(count('weight = 0')).toBe(60)
    expect(count('weight = 1')).toBe(942)
    const shared = db
      .prepare("SELECT source, weight, project FROM tm WHERE source IN ('Debug Bar', ?) ORDER BY source")
      .all('Adds a debug menu to the admin bar that shows query, cache, and other helpful debugging information.')
    expect(shared).toEqual([
      expect.objectContaining({ weight: 1, project: 'wp-plugins/debug-bar/dev' }),
      expect.objectContaining({ weight: 1, project: 'wp-plugins/debug-bar/dev' }),
    ])
  })

  // built and stale are only checked as strings, and the summary is printed
  // on the terminal and in the TUI as rules fetch's is: an erase sequence in
  // either would clear the lines the person is answering on.
  it('shows control characters in the manifest dates as escapes', async () => {
    await publish({ built: '\u001b[2J\u001b[H', projects: [{ path: 'wp/dev', units: 1, stale: '\u009b2K' }] })
    const plan = await planTmFetch('tr', dataClient, db)
    const text = plan.summary.join('\n')
    expect(text).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/)
    expect(text).toContain('built \\u{1b}[2J\\u{1b}[H')
    expect(text).toContain('(oldest \\u{9b}2K)')
  })

  it('says how many projects are long text', async () => {
    await publish({
      projects: [
        { path: 'wp/dev', units: 1 },
        { path: 'wp/dev-readme', units: 1, kind: 'long-text' },
        { path: 'wp/release-notes', units: 1, kind: 'long-text' },
        { path: 'wp/other', units: 1, kind: 'something-new' },
      ],
    })
    const plan = await planTmFetch('tr', dataClient, db)
    expect(plan.summary).toContain('2 long-text projects (readmes, release notes); their strings rank below the rest.')
  })

  it('says nothing about long text when no project is', async () => {
    await publish({ projects: [{ path: 'wp/dev', units: 1 }, { path: 'wp/other', units: 1, kind: 'something-new' }] })
    const plan = await planTmFetch('tr', dataClient, db)
    expect(plan.summary.join('\n')).not.toContain('long-text')
  })
})

describe('what polyglots-data does not have any more', () => {
  const OLD = '2026-12-01T03:31:08.554Z'
  const NEW = '2026-12-26T07:29:57.953Z'
  const unit = (source: string, target: string, project?: string, context?: string) =>
    `<tu>${context === undefined ? '' : `<prop type="x-context">${context}</prop>`}${project === undefined ? '' : `<prop type="x-project">${project}</prop>`}<tuv xml:lang="en"><seg>${source}</seg></tuv><tuv xml:lang="tr-TR"><seg>${target}</seg></tuv></tu>`
  const BUILD = {
    built: NEW,
    builds: [OLD, NEW],
    projects: [{ path: 'wp/dev', units: 3 }],
  }
  const row = (source: string, target: string, project: string, context?: string) => ({ source, target, locale: 'tr', project, ...(context === undefined ? {} : { context }) })
  const held = () => (db.prepare("SELECT source, target FROM tm WHERE locale = 'tr' ORDER BY source, target").all() as Array<{ source: string; target: string }>).map((r) => `${r.source}: ${r.target}`)

  beforeEach(async () => {
    await publishTmx(unit('None', 'Hiçbir', 'wp/dev') + unit('Post', 'Yazı', 'wp/dev', 'noun') + unit('Bare', 'Çıplak'), BUILD)
    insertTmIfAbsent(db, [row('None', 'Hiç bir', 'wp/dev'), row('Post', 'Yazı', 'wp/dev', 'noun'), row('Post', 'Yazı', 'wp/dev', 'verb'), row('Bare', 'Yalın', 'polyglots-data'), row('Left', 'Sol', 'wp-plugins/woo/dev')], OLD)
    insertTmIfAbsent(db, [row('Undated', 'Tarihsiz', 'wp/dev')], '2026-11-01T00:00:00.000Z')
    insertTmIfAbsent(db, [{ ...row('None', 'Kein', 'wp/dev'), locale: 'de' }], OLD)
    upsertTm(db, [row('Mine', 'Benim', 'wp/dev')])
  })

  const STAYS = ['Left: Sol', 'Mine: Benim', 'Post: Yazı', 'Undated: Tarihsiz']

  it('is found by a plain fetch, which removes nothing', async () => {
    const before = held()
    const { replaced, added } = await runTmFetch(await planTmFetch('tr', dataClient, db), dataClient, { db })
    expect(added).toBe(2)
    expect(replaced!.rows).toHaveLength(3)
    expect(held()).toEqual(expect.arrayContaining(before))
  })

  it('goes with a refresh, and the rows of the person, of another locale, of an unknown date and of a project that is missing stay', async () => {
    const before = held()
    const preview = await previewTmRefresh(await planTmFetch('tr', dataClient, db, { refresh: true }), dataClient, { db })
    expect(held()).toEqual(before)
    expect(refreshLines(preview)).toEqual([
      'New: 2 strings. To remove: 3 strings that polyglots-data does not have any more.',
      '1 string stays, because this build does not have its project: wp-plugins/woo/dev (1).',
      'Your own strings stay as they are.',
    ])
    expect(await applyTmRefresh(preview, { db })).toEqual({ removed: 3, added: 2 })
    expect(held()).toEqual([...STAYS, 'Bare: Çıplak', 'None: Hiçbir'].sort())
    expect(count("locale = 'de'")).toBe(1)
    // The index of the search goes with them.
    expect(db.prepare("SELECT COUNT(*) n FROM tm_fts WHERE tm_fts MATCH 'none'").get()).toEqual({ n: 2 })
    expect((await previewTmRefresh(preview.plan, dataClient, { db })).replaced!.rows).toEqual([])
  })

  // The person has made it theirs between the question and the answer.
  it('leaves a row that was imported since', async () => {
    const { replaced } = await runTmFetch(await planTmFetch('tr', dataClient, db), dataClient, { db })
    upsertTm(db, [row('None', 'Hiç bir', 'wp/dev')])
    expect(await removeReplaced(replaced!, db)).toBe(2)
    expect(held()).toContain('None: Hiç bir')
  })

  it.each([[undefined], ['2026-12-01'], [[1, 2]]])('cannot be told from the rest without a list of the builds: %s', async (builds) => {
    await server!.close()
    await publishTmx(unit('None', 'Hiçbir', 'wp/dev'), { ...BUILD, builds, units: 1 })
    const plan = await planTmFetch('tr', dataClient, db)
    const preview = await previewTmRefresh(plan, dataClient, { db })
    expect(preview.replaced).toBeUndefined()
    expect(refreshLines(preview)[1]).toContain('nothing can be removed')
    expect(await applyTmRefresh(preview, { db })).toEqual({ removed: 0, added: 1 })
    expect((await runTmFetch(plan, dataClient, { db })).replaced).toBeUndefined()
  })

  it('is not removed while a run goes', async () => {
    const plan = await planTmFetch('tr', dataClient, db)
    const preview = await previewTmRefresh(plan, dataClient, { db })
    const jobs = openJobsDb()
    startRun(jobs, { file: '/f/a.po', command: 'review', locale: 'tr', nplurals: 2, batchSize: 10, engine: 'claude' })
    jobs.close()
    const before = held()
    for (const attempt of [() => previewTmRefresh(plan, dataClient, { db }), () => applyTmRefresh(preview, { db }), () => removeReplaced(preview.replaced!, db)]) {
      await expect(attempt()).rejects.toThrow(/A review of a.po is going, and it works with the translation memory/)
    }
    expect(held()).toEqual(before)
  })
})
