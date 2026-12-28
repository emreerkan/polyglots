import Database from 'better-sqlite3'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveConfig, unsetConfig } from '../../../src/config.js'
import { openJobsDb } from '../../../src/jobs/db.js'
import { endRun, startRun } from '../../../src/jobs/runs.js'
import { refusalUnread } from '../../../src/glossary/editor/during-run.js'
import type { GlossaryDiff, GlossaryRow } from '../../../src/glossary/types.js'
import { dbFile, glossaryEditorSettingsFile } from '../../../src/paths.js'
import { startWork } from '../../../src/serve/api/setup-works.js'
import type { Services } from '../../../src/serve/services.js'
import { openDb } from '../../../src/storage/db.js'
import { effectiveGlossary } from '../../../src/storage/glossary-edits.js'
import { replaceGlossary } from '../../../src/storage/glossary.js'
import { applyGlossarySync, previewGlossarySync } from '../../../src/commands/glossary-sync.js'
import { glossaryCount, glossaryRows } from '../../../src/tui/setup.js'
import { headOnly, own, send } from '../helpers.js'
import { fakeServices, startApi, type Api, type FakeJobs } from '../services.js'

// The glossary editor of the web interface, against a database of the test's own.

let api: Api
let services: Services
let told: string[]
let errors: string[]
/** What translate.wordpress.org has, once `answers` is called. */
let answers: () => void

const inDb = <T>(work: (db: Database.Database) => T): T => {
  const db = openDb()
  try {
    return work(db)
  } finally {
    db.close()
  }
}
const terms = (locale = 'tr') => inDb((db) => effectiveGlossary(db, locale)).map(({ term, translation, origin }) => [term, translation, origin])
const entry = (sourceTerm: string, translation: string, locale = 'tr') => ({ locale, sourceTerm, translation, partOfSpeech: 'noun' })
const row = (term: string, translation: string): GlossaryRow => ({ term, pos: 'noun', translation, notes: '' })
const adding = (...added: GlossaryRow[]): GlossaryDiff => ({ added, changed: [], deleted: [] })
const PATHS = ['/api/glossary/save', '/api/glossary/discard'] as const

beforeEach(async () => {
  saveConfig({ defaultLocale: 'tr' })
  inDb((db) => {
    replaceGlossary(db, 'tr', [entry('post', 'yazı'), entry('course', 'kurs')])
    replaceGlossary(db, 'de', [entry('post', 'Beitrag', 'de')])
  })
  told = []
  errors = []
  const site = new Promise<void>((resolve) => (answers = resolve))
  services = fakeServices({
    glossaryCount: (locale) => glossaryCount(locale),
    termCount: (locale) => glossaryRows(locale).length,
    previewGlossarySync: async ({ locale }) => {
      await site
      return previewGlossarySync({ locale, fetch: async () => 'en,tr,pos,description\npost,gönderi,noun,\nuser,kullanıcı,noun,\n' as never })
    },
    applyGlossarySync: (preview) => applyGlossarySync(preview),
    onError: (err) => void errors.push(err.message),
  })
  services.changes.subscribe((what) => told.push(what))
  api = await startApi(services, (err) => void errors.push(err.message))
})
afterEach(async () => {
  answers()
  await vi.waitFor(() => expect(services.busy.count()).toBe(0))
  await api.server.close()
})

const load = async () => (await api.get('/api/glossary')).value as { locale: string; stamp: string; rows: unknown[]; localEdits: number }
const save = async (diff: GlossaryDiff, over: Record<string, unknown> = {}) => {
  const { locale, stamp } = await load()
  return api.post('/api/glossary/save', { locale, stamp, diff, ...over })
}
const put = async (path: string, body: unknown) => {
  const res = await send(api.port, path, { method: 'PUT', headers: { ...own(api.port), ...api.headers }, body: JSON.stringify(body) })
  return { status: res.status, value: JSON.parse(res.body) }
}
const status = async () => (await api.get('/api/glossary/status')).value
/** Work of the setup that goes on until the test ends it. */
function begin(kind: 'glossary' | 'memory', about: { locale: string; from: 'file' | 'wporg' | 'published' }): () => Promise<void> {
  let end!: () => void
  const wait = new Promise<void>((resolve) => (end = resolve))
  startWork(services, kind, about as never, async () => (await wait, { ...about, terms: 1, strings: 1, removed: [] }) as never)
  return async () => {
    end()
    await vi.waitFor(() => expect(services.busy.count()).toBe(0))
  }
}

describe('the glossary of the locale', () => {
  it('is read with its stamp and the number of the person’s own changes, and follows the settings', async () => {
    expect(await load()).toMatchObject({ mode: 'db', locale: 'tr', localEdits: 0, rows: [{ term: 'course' }, { term: 'post', translation: 'yazı', origin: 'wporg' }] })
    saveConfig({ defaultLocale: 'de' })
    expect(await load()).toMatchObject({ locale: 'de', rows: [{ translation: 'Beitrag' }] })
  })

  it('takes the changes of the page, says what the next ones go by, and tells every window', async () => {
    const { stamp } = await load()
    const answer = await save(adding(row('user', 'kullanıcı')))
    expect(answer.status).toBe(200)
    expect(answer.value.stamp).not.toBe(stamp)
    expect(terms()).toEqual([['course', 'kurs', 'wporg'], ['post', 'yazı', 'wporg'], ['user', 'kullanıcı', 'added']])
    expect(terms('de')).toEqual([['post', 'Beitrag', 'wporg']])
    expect(told).toEqual(['setup'])
    expect((await load()).stamp).toBe(answer.value.stamp)
  })

  it('discards every change of the person’s own', async () => {
    await save(adding(row('user', 'kullanıcı')))
    told.length = 0
    const { locale, stamp } = await load()
    expect((await api.post('/api/glossary/discard', { locale, stamp })).status).toBe(200)
    expect(terms()).toEqual([['course', 'kurs', 'wporg'], ['post', 'yazı', 'wporg']])
    expect(told).toEqual(['setup'])
  })

  it('is not written over by a page that has not seen the last change: 412', async () => {
    const { locale, stamp } = await load()
    await save(adding(row('user', 'kullanıcı')))
    for (const path of PATHS) {
      const answer = await api.post(path, { locale, stamp, diff: adding(row('a', 'b')) })
      expect([path, answer.status, answer.value.message]).toEqual([path, 412, 'The glossary has changed since you opened it.'])
    }
    expect(terms()).toHaveLength(3)
  })

  // Two glossaries with nothing in them have the same stamp.
  it('is not written into by a page that shows another locale: 412', async () => {
    const { stamp } = await load()
    for (const locale of ['de', '../de', undefined, 7]) {
      for (const path of PATHS) {
        const answer = await api.post(path, { locale, stamp, diff: adding(row('a', 'b')) })
        expect([path, locale, answer.status]).toEqual([path, locale, 412])
      }
    }
    expect([terms(), terms('de')].flat()).toHaveLength(3)
    expect(told).toEqual([])
  })

  it('takes nothing that is no save, and names the rows that cannot be', async () => {
    for (const diff of [undefined, 'x', { added: [{ term: 1 }], changed: [], deleted: [] }]) expect((await save(diff as never)).status).toBe(400)
    const { status: code, value } = await save(adding(row('', 'b'), { ...row('a', 'b'), pos: 'x' }))
    expect([code, value.message]).toEqual([400, 'The glossary was not saved: fix these rows first. Added row 1: no term; Added row 2 (a): unknown part of speech "x"'])
    expect((await api.post('/api/glossary/discard', { locale: 'tr' })).status).toBe(400)
    expect(terms()).toHaveLength(2)
    expect(errors).toEqual([])
  })

  it('asks for a locale first, while there is none', async () => {
    unsetConfig('defaultLocale')
    for (const answer of [await api.get('/api/glossary'), ...(await Promise.all(PATHS.map((path) => api.post(path, { locale: 'tr', stamp: '' }))))]) {
      expect([answer.status, answer.value.message]).toEqual([409, 'Choose your locale first.'])
    }
    expect(await status()).toEqual({ hasTerms: false, isComing: false })
  })
})

// W-08.
describe('beside the work of the setup', () => {
  it.each([
    ['its own glossary that is fetched', 'glossary', { locale: 'tr', from: 'wporg' }, /being fetched from translate\.wordpress\.org/],
    ['a glossary file for any locale', 'glossary', { locale: 'de', from: 'file' }, /file is being added/],
    ['a file that is read into the memory', 'memory', { locale: 'de', from: 'file' }, /file is being added/],
  ] as const)('writes nothing during %s, says so with 409, and does when it has ended', async (_what, kind, about, words) => {
    const { locale, stamp } = await load()
    const end = begin(kind, about)
    for (const path of PATHS) {
      const answer = await api.post(path, { locale, stamp, diff: adding(row('user', 'kullanıcı')) })
      expect([path, answer.status]).toEqual([path, 409])
      expect(answer.value.message).toMatch(words)
    }
    expect(terms()).toHaveLength(2)
    // To read it is no harm.
    expect((await api.get('/api/glossary')).status).toBe(200)
    await end()
    expect((await save(adding(row('user', 'kullanıcı')))).status).toBe(200)
  })

  it.each([
    ['the glossary of another locale', 'glossary', { locale: 'de', from: 'wporg' }],
    ['the memory that is published, which is added in small pieces', 'memory', { locale: 'tr', from: 'published' }],
  ] as const)('writes beside %s', async (_what, kind, about) => {
    const end = begin(kind, about)
    expect((await save(adding(row('user', 'kullanıcı')))).status).toBe(200)
    await end()
  })

  // The other way round, with the real fetch of the setup and only its site a fake.
  it('has the first terms of a person stay when the fetch of a glossary is asked for before them and begins after', async () => {
    inDb((db) => replaceGlossary(db, 'tr', []))
    // What it waits for.
    const end = begin('memory', { locale: 'tr', from: 'file' })
    await api.post('/api/setup/parts', { part: 'glossary' })
    expect(await status()).toMatchObject({ hasTerms: false, isComing: true })
    inDb((db) => db.prepare("INSERT INTO glossary_edits (locale, kind, term, pos, translation, notes, created_at, updated_at) VALUES ('tr', 'add', 'user', 'noun', 'üye', '', '1', '1')").run())
    answers()
    await end()
    expect(terms()).toEqual([['user', 'üye', 'added']])
    expect(await status()).toMatchObject({ hasTerms: true, isComing: false })
  })

  it('has them stay too when they came while the glossary was on its way', async () => {
    inDb((db) => replaceGlossary(db, 'tr', []))
    await api.post('/api/setup/parts', { part: 'glossary' })
    const { stamp } = await load()
    expect((await api.post('/api/glossary/save', { locale: 'tr', stamp, diff: adding(row('user', 'üye')) })).status).toBe(409)
    // From the terminal, which knows of no fetch here.
    inDb((db) => db.prepare("INSERT INTO glossary_edits (locale, kind, term, pos, translation, notes, created_at, updated_at) VALUES ('tr', 'add', 'user', 'noun', 'üye', '', '1', '1')").run())
    answers()
    await vi.waitFor(() => expect(services.busy.count()).toBe(0))
    expect(terms()).toEqual([['user', 'üye', 'added']])
  })

  it('has a save that was refused fit in after the fetch, or be refused as old, and never lost under it', async () => {
    const before = await load()
    await api.post('/api/setup/glossary', { from: 'wporg' })
    expect((await api.post('/api/glossary/save', { locale: 'tr', stamp: before.stamp, diff: adding(row('page', 'sayfa')) })).status).toBe(409)
    answers()
    await vi.waitFor(() => expect(services.busy.count()).toBe(0))
    expect(terms().map(([term]) => term)).toEqual(['post', 'user'])
    expect((await api.post('/api/glossary/save', { locale: 'tr', stamp: before.stamp, diff: adding(row('page', 'sayfa')) })).status).toBe(412)
    expect((await save(adding(row('page', 'sayfa')))).status).toBe(200)
  })

  it('says to try again when another program holds the database', async () => {
    const { locale, stamp } = await load()
    const other = new Database(dbFile())
    other.exec('BEGIN IMMEDIATE')
    try {
      const before = performance.now()
      const answer = await api.post('/api/glossary/save', { locale, stamp, diff: adding(row('user', 'kullanıcı')) })
      expect(answer.status).toBe(503)
      // Nobody else is answered meanwhile, and the database by itself waits for five seconds.
      expect(performance.now() - before).toBeLessThan(3500)
      expect(answer.value.message).toMatch(/try again/i)
    } finally {
      other.exec('ROLLBACK')
      other.close()
    }
    expect(errors).toEqual([])
  })
})

// As the pieces of a published memory are written, one after the other.
it('waits for a short write of another program, and is saved then', async () => {
  const { locale, stamp } = await load()
  const holder = spawn(process.execPath, ['-e', `const db = new (require('better-sqlite3'))(${JSON.stringify(dbFile())}); db.exec('BEGIN IMMEDIATE'); console.log('held'); setTimeout(() => { db.exec('COMMIT'); db.close() }, 400)`], { stdio: ['ignore', 'pipe', 'inherit'] })
  const ended = once(holder, 'exit')
  await once(holder.stdout, 'data')
  const answer = await api.post('/api/glossary/save', { locale, stamp, diff: adding(row('user', 'kullanıcı')) })
  expect([answer.status, terms().length]).toEqual([200, 3])
  await ended
})

it('writes no line break and no control character into a row, and finds one that has them', async () => {
  inDb((db) => db.prepare("INSERT INTO glossary_edits (locale, kind, term, pos, translation, notes, base_snapshot, created_at, updated_at) VALUES ('tr', 'add', ?, 'noun', 'x', '', '[]', '1', '1')").run('old\nterm'))
  const { rows } = await load()
  const old = rows.find((one) => (one as GlossaryRow).term === 'old\nterm') as never
  expect((await save({ added: [row(' us\0er\r\nname ', 'kul\u001flanıcı')], changed: [{ from: old, to: row('new\nterm', 'y') }], deleted: [] })).status).toBe(200)
  expect(terms().slice(2)).toEqual([['new term', 'y', 'added'], ['user name', 'kullanıcı', 'added']])
  expect((await save(adding(row('\0', 'x')))).status).toBe(400)
})

// A run keeps its verdicts under the glossary that it began with.
describe('during a run', () => {
  const tried = async () => {
    const { locale, stamp } = await load()
    const answers = await Promise.all(PATHS.map((path) => api.post(path, { locale, stamp, diff: adding(row('user', 'kullanıcı')) })))
    expect(terms()).toHaveLength(2)
    return answers.map(({ status, value }) => [status, value.message])
  }
  const refused = (which: string) => PATHS.map(() => [409, `${which}, and it works with the glossary as it was when it began. Wait for it to end, or stop it, and try again.`])

  it.each([['review', 'A review of a.po is going'], ['translate', 'A translation of a.po is going'], ['fetch', 'A fetch of a.po is going']] as const)('writes nothing, and names the %s that goes', async (kind, which) => {
    const jobs = services.jobs as FakeJobs
    jobs.put({ id: 'r', kind, title: 'a.po' })
    expect(await tried()).toEqual(refused(which))
    // To read it, and how it is shown, is no harm.
    expect((await put('/api/glossary/settings', {})).status).toBe(200)
    jobs.change('r', { state: 'done', endedAt: 2 })
    expect((await save(adding(row('user', 'kullanıcı')))).status).toBe(200)
  })

  it('names one of a terminal, and says so of one that it cannot name', async () => {
    let going: number | 'unknown' = 1
    services.liveRunCount = () => going
    const jobsDb = openJobsDb()
    const id = startRun(jobsDb, { file: '/tmp/b.po', command: 'review', locale: 'de', nplurals: 2, batchSize: 25, engine: 'claude' })
    expect(await tried()).toEqual(refused('A review of b.po is going in a terminal'))
    endRun(jobsDb, id, 'stopped')
    jobsDb.close()
    // Between the two looks at them it can have ended.
    expect(await tried()).toEqual(refused('A run is going'))
    going = 'unknown'
    expect(await tried()).toEqual(PATHS.map(() => [409, refusalUnread()]))
    going = 0
    expect((await save(adding(row('user', 'kullanıcı')))).status).toBe(200)
  })
})

describe('the settings of the editor', () => {
  it('are kept in the file of the command, with nothing in it but what they are', async () => {
    expect((await api.get('/api/glossary/settings')).value).toMatchObject({ sort: 'file', wrap: true })
    expect((await put('/api/glossary/settings', { sort: 'term-asc', wrap: 'x', evil: 1 })).status).toBe(200)
    expect((await api.get('/api/glossary/settings')).value).toMatchObject({ sort: 'term-asc', wrap: true })
    expect(JSON.parse(readFileSync(glossaryEditorSettingsFile(), 'utf8'))).not.toHaveProperty('evil')
  })
})

describe('the fences', () => {
  const ROUTES = [['GET', '/api/glossary'], ['GET', '/api/glossary/status'], ['GET', '/api/glossary/settings'], ['PUT', '/api/glossary/settings'], ...PATHS.map((path) => ['POST', path] as const)] as const

  it('let nobody in without the session, and no other site with it', async () => {
    for (const [method, path] of ROUTES) {
      const body = method === 'GET' ? {} : { body: '{}' }
      expect([path, (await send(api.port, path, { method, headers: own(api.port), ...body })).status]).toEqual([path, 401])
      const { origin: _origin, ...other } = own(api.port)
      const strange = { ...other, ...api.headers, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }
      expect([path, (await send(api.port, path, { method, headers: strange, ...body })).status]).toEqual([path, 403])
    }
    expect(existsSync(glossaryEditorSettingsFile())).toBe(false)
  })

  it('refuse a body of more than a megabyte before it is read', async () => {
    for (const path of PATHS) expect(await headOnly(api.port, path, { ...own(api.port), ...api.headers, 'content-length': String(2 * 1024 * 1024) })).toContain(' 413 ')
  })
})
