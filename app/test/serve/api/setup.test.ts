import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { syncGlossary } from '../../../src/commands/glossary-sync.js'
import { planRulesFetch } from '../../../src/commands/rules-fetch.js'
import { planTmFetch } from '../../../src/commands/tm-fetch.js'
import { importTmx } from '../../../src/commands/tm-import.js'
import type { ConnectOptions, ConnectResult } from '../../../src/agent/connect.js'
import { loadConfig, loadSecrets, saveConfig } from '../../../src/config.js'
import { dataClient } from '../../../src/data/download.js'
import { secretsFile, visibleDir } from '../../../src/paths.js'
import type { PublishedAnswer, ReviewersAnswer, SetupAnswer, SetupWorks } from '../../../src/serve/api-types.js'
import { problemOf } from '../../../src/serve/api/setup-works.js'
import type { Services } from '../../../src/serve/services.js'
import { glossaryCount, memoryCount } from '../../../src/tui/setup.js'
import { DEFAULT_TUI_STATE } from '../../../src/tui/state.js'
import { bytes, serve, type TestServer } from '../../data/server.js'
import { agentStatus, manifestWith, memoryTuiState, rulesEntry, tmEntry, unusableAgent } from '../../tui/helpers.js'
import { own, send } from '../helpers.js'
import { fakeServices, startApi, type Api } from '../services.js'

// The setup's routes: what they do, what they write down, and that nothing the
// engine says for a terminal comes out of them.

let api: Api
let services: Services
let told: string[]
let site: TestServer | undefined
// Every answer, for what must be in none.
let said: string

async function start(patch: Partial<Services> = {}): Promise<void> {
  await api?.server.close()
  services = fakeServices({ ...memoryTuiState(DEFAULT_TUI_STATE), localeConfigured: () => loadConfig().defaultLocale !== undefined, ...patch })
  told = []
  services.changes.subscribe((what) => told.push(what))
  api = await startApi(services)
}
beforeEach(async () => {
  said = ''
  saveConfig({ defaultLocale: 'tr' })
  await start()
})
afterEach(async () => {
  await api.server.close()
  await site?.close()
  site = undefined
  vi.unstubAllEnvs()
})

async function ask<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; value: T }> {
  const headers = { ...own(api.port), ...api.headers }
  const res = await send(api.port, path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  said += res.body
  return { status: res.status, value: JSON.parse(res.body) as T }
}
const works = async () => (await ask<SetupWorks>('GET', '/api/setup/works')).value
/** Starts work and gives how it ended. */
async function through<K extends keyof SetupWorks>(kind: K, path: string, body?: unknown): Promise<SetupWorks[K]> {
  expect(await ask('POST', path, body ?? {})).toMatchObject({ status: 200, value: { [kind]: { state: 'running' } } })
  await vi.waitFor(async () => expect((await works())[kind]?.state).not.toBe('running'), { timeout: 5000 })
  return (await works())[kind]
}
/** A file in the folder for the files, by the id that the server gives it. */
function added(name: string, text: string): string {
  const path = join(services.workingFolder(), name)
  writeFileSync(path, text)
  return services.files.issue(path).id
}
const wizard = () => services.loadTuiState().wizard
function held<T>() {
  let end!: (value: T) => void
  let fail!: (err: Error) => void
  const promise = new Promise<T>((resolve, reject) => ((end = resolve), (fail = reject)))
  return { promise, end, fail }
}

describe('GET /api/setup', () => {
  it('says what is there, and of a key only that it is', async () => {
    vi.stubEnv('DEEPL_API_KEY', 'sk-very-secret')
    await start({ glossaryCount: () => 5, memoryCount: () => 9, hasLocaleRules: () => true })
    const { value } = await ask<SetupAnswer>('GET', '/api/setup')
    expect(value).toMatchObject({
      locale: { id: 'tr', wp: 'tr_TR', name: 'Turkish' }, glossaryTerms: 5, memoryStrings: 9, hasRules: true,
      draftEngine: 'deepl', keys: { deepl: true, openai: false }, usageAnswered: false,
      setup: { done: 6, total: 6 },
    })
    expect(said).not.toContain('sk-very-secret')
  })

  it('is complete for a person who has done it in the terminal app', async () => {
    await start({ ...memoryTuiState({ ...DEFAULT_TUI_STATE, wizard: { ...DEFAULT_TUI_STATE.wizard, dismissed: true } }), glossaryCount: () => 5, memoryCount: () => 9, hasLocaleRules: () => true })
    services.saveConfig({ defaultDraftEngine: 'none' })
    expect((await ask<SetupAnswer>('GET', '/api/setup')).value.setup).toMatchObject({ done: 6, finished: true })
  })
})

describe('the AI', () => {
  const agents = [
    agentStatus('claude'),
    agentStatus('antigravity', { usable: false, auth: { state: 'signed-out', detail: 'run agy login' }, reason: 'antigravity run agy login' }),
    unusableAgent('codex', 'codex not on PATH'),
  ]

  it('gives each its state, the ready ones first, and no word of the engine', async () => {
    await start({ discoverAgents: async () => agents, discoverModels: async () => [] })
    expect((await ask<ReviewersAnswer>('GET', '/api/setup/reviewers')).value).toEqual({
      chosen: 'claude',
      choices: [{ id: 'claude', state: 'ready' }, { id: 'antigravity', state: 'signed-out' }, { id: 'codex', state: 'not-installed' }, { id: 'none', state: 'ready' }],
    })
    expect(said).not.toMatch(/agy|PATH/)
  })

  it('looks again, asks for the account, and tells the page', async () => {
    const discoverAgents = vi.fn(async (opts: { account?: boolean } = {}) => (opts.account ? agents : [agentStatus('claude'), agentStatus('antigravity')]))
    await start({ discoverAgents, discoverModels: async () => [] })
    const { value } = await ask<ReviewersAnswer>('POST', '/api/setup/reviewers/check', {})
    expect(value.choices).toContainEqual({ id: 'antigravity', state: 'signed-out' })
    // The cache that everybody else reads is made new as well.
    expect(discoverAgents.mock.calls.map(([opts]) => opts)).toEqual(expect.arrayContaining([{ refresh: true }, { refresh: true, account: true }]))
    expect(told).toContain('setup')
  })

  it('chooses one that is ready, and none that is not or is not there', async () => {
    await start({ discoverAgents: async () => agents, discoverModels: async () => [] })
    expect((await ask('PUT', '/api/setup/reviewer', { reviewer: 'codex' })).status).toBe(409)
    expect((await ask('PUT', '/api/setup/reviewer', { reviewer: 'local' })).status).toBe(400)
    expect((await ask('PUT', '/api/setup/reviewer', { reviewer: '--help' })).status).toBe(400)
    expect(loadConfig().reviewProvider).toBe('claude')
    expect(told).toEqual([])
    expect((await ask('PUT', '/api/setup/reviewer', { reviewer: 'none' })).value).toMatchObject({ setup: { steps: { provider: 'done' } } })
    expect(loadConfig().reviewProvider).toBe('none')
    expect(wizard().confirmed).toEqual(['provider'])
    expect(told.sort()).toEqual(['settings', 'setup'])
  })

  it('installs only after a yes', async () => {
    const connectAgent = vi.fn(async (): Promise<ConnectResult> => ({ state: 'ready' }))
    await start({ discoverAgents: async () => agents, connectAgent })
    for (const install of [undefined, false, 'yes']) expect((await ask('POST', '/api/setup/reviewers/connect', { reviewer: 'codex', install })).status).toBe(409)
    expect((await ask('POST', '/api/setup/reviewers/connect', { reviewer: 'none', install: true })).status).toBe(400)
    expect(connectAgent).not.toHaveBeenCalled()
    expect(await through('reviewer', '/api/setup/reviewers/connect', { reviewer: 'codex', install: true })).toMatchObject({ state: 'done', reviewer: 'codex', installs: true })
    expect(loadConfig().reviewProvider).toBe('codex')
    expect(wizard().confirmed).toEqual(['provider'])
    expect(told).toContain('settings')
  })

  it('says how far it is, holds the server, starts once, and can be ended', async () => {
    let opts!: ConnectOptions
    const connectAgent = vi.fn((_provider: string, given: ConnectOptions) => {
      opts = given
      return new Promise<ConnectResult>((resolve) => given.signal.addEventListener('abort', () => resolve({ state: 'cancelled' })))
    })
    await start({ discoverAgents: async () => agents, connectAgent })
    expect((await ask('POST', '/api/setup/reviewers/connect', { reviewer: 'antigravity' })).status).toBe(200)
    expect(services.busy.count()).toBe(1)
    opts.onUpdate({ stage: 'sign-in', url: 'https://accounts.example/a' })
    // What a page that is loaded again finds.
    expect((await works()).reviewer).toMatchObject({ state: 'running', stage: 'sign-in', signInUrl: 'https://accounts.example/a', installs: false })
    expect((await ask('POST', '/api/setup/reviewers/connect', { reviewer: 'antigravity' })).status).toBe(409)
    expect(connectAgent).toHaveBeenCalledTimes(1)
    await ask('POST', '/api/setup/reviewers/cancel', {})
    await vi.waitFor(async () => expect((await works()).reviewer).toBeUndefined())
    expect(services.busy.count()).toBe(0)
    expect(loadConfig().reviewProvider).toBe('claude')
  })

  it.each<[Extract<ConnectResult, { state: 'failed' }>, string]>([
    [{ state: 'failed', stage: 'install', detail: 'curl: (6) run agy login' }, 'install'],
    [{ state: 'failed', stage: 'install', notFound: true }, 'not-found'],
    [{ state: 'failed', stage: 'sign-in', detail: 'agy login' }, 'sign-in'],
    [{ state: 'failed', stage: 'connect', detail: 'agy mcp add exited 1' }, 'connect'],
  ])('names what failed, without what a terminal was told: %j', async (result, problem) => {
    await start({ discoverAgents: async () => agents, connectAgent: async () => result })
    const ended = await through('reviewer', '/api/setup/reviewers/connect', { reviewer: 'codex', install: true })
    expect(ended).toEqual({ reviewer: 'codex', installs: true, startedAt: expect.any(Number), state: 'failed', problem })
    expect(said).not.toMatch(/curl|agy/)
    expect(loadConfig().reviewProvider).toBe('claude')
  })
})

describe('the drafts', () => {
  it('saves the engine', async () => {
    expect((await ask('PUT', '/api/setup/drafts', { engine: 'none' })).value).toMatchObject({ draftEngine: 'none', setup: { steps: { keys: 'done' } } })
    expect(wizard().confirmed).toEqual(['keys'])
    expect((await ask('PUT', '/api/setup/drafts', { engine: 'x' })).status).toBe(400)
  })

  it('saves a key, and never gives it back', async () => {
    const { status, value } = await ask<SetupAnswer>('PUT', '/api/setup/key', { engine: 'openai', key: '  sk-very-secret\n' })
    expect([status, value.keys]).toEqual([200, { deepl: false, openai: true }])
    expect(loadSecrets().OPENAI_API_KEY).toBe('sk-very-secret')
    for (const path of ['/api/setup', '/api/setup/works', '/api/setup/reviewers', '/api/setup/published', '/api/system/info', '/api/locales']) await ask('GET', path)
    expect(said).not.toContain('sk-very-secret')
  })

  it.each([[''], ['  '], [undefined], [5], ['two words'], ['a\nB=c'], ['k'.repeat(1001)]])('refuses %j for a key without a word of it', async (key) => {
    const { status, value } = await ask('PUT', '/api/setup/key', { engine: 'deepl', key })
    expect(status).toBe(400)
    if (typeof key === 'string' && key.trim() !== '') expect(value.message).not.toContain(key)
    expect(existsSync(secretsFile())).toBe(false)
  })

  it('does not say why a key could not be saved, which could quote it', async () => {
    await start({ saveSecret: () => { throw new Error('cannot write sk-very-secret') } })
    expect((await ask('PUT', '/api/setup/key', { engine: 'deepl', key: 'sk-very-secret' })).status).toBe(500)
    expect(said).not.toContain('sk-very-secret')
  })
})

describe('the glossary', () => {
  it('comes from translate.wordpress.org, with what was removed for it', async () => {
    const removed = [{ term: 'cart', pos: 'noun', local: { translation: 'araba' }, wporg: [{ translation: 'sepet' }] }, { term: 'old', pos: '', wporg: [] }]
    await start({ syncGlossary: (async () => ({ entries: 42, kept: 0, removed })) as unknown as Services['syncGlossary'] })
    expect(await through('glossary', '/api/setup/glossary', { from: 'wporg' })).toMatchObject({
      state: 'done', locale: 'tr', terms: 42, removed: [{ term: 'cart', mine: 'araba', theirs: ['sepet'] }, { term: 'old', theirs: [] }],
    })
    expect(wizard().locales.tr?.confirmed).toEqual(['glossary'])
    expect(told.filter((what) => what === 'setup')).toHaveLength(2)
  })

  it('cannot be fetched twice at once, and is found by a page that is loaded again', async () => {
    const sync = held<{ entries: number; kept: number; removed: [] }>()
    const syncing = vi.fn(() => sync.promise)
    await start({ syncGlossary: syncing })
    await ask('POST', '/api/setup/glossary', { from: 'wporg' })
    expect((await ask('POST', '/api/setup/glossary', { from: 'wporg' })).status).toBe(409)
    expect(syncing).toHaveBeenCalledTimes(1)
    expect(services.busy.count()).toBe(1)
    expect((await works()).glossary).toMatchObject({ state: 'running', from: 'wporg' })
    sync.end({ entries: 1, kept: 0, removed: [] })
    await vi.waitFor(() => expect(services.busy.count()).toBe(0))
  })

  it('is left alone while a run goes, here or anywhere', async () => {
    await start({ liveRunCount: () => 1 })
    expect((await ask('POST', '/api/setup/glossary', { from: 'wporg' })).status).toBe(409)
    await start({ liveRunCount: () => 'unknown' })
    expect((await ask('POST', '/api/setup/rules', {})).status).toBe(409)
    expect(services.syncGlossary).not.toHaveBeenCalled()
  })

  it('comes from a file, in the real database', async () => {
    await start({ glossaryCount })
    const fileId = added('terms.csv', 'en,tr,pos,description\ncart,sepet,noun,\nsettings,ayarlar,noun,\n')
    expect(await through('glossary', '/api/setup/glossary', { from: 'file', fileId })).toMatchObject({ state: 'done', terms: 2 })
    expect((await ask<SetupAnswer>('GET', '/api/setup')).value).toMatchObject({ glossaryTerms: 2, setup: { steps: { glossary: 'done' } } })
  })

  it.each([
    ['other-locale', 'en,de,pos,description\ncart,Warenkorb,noun,\n'],
    ['unreadable', 'something else entirely'],
    ['unreadable', 'en,tr,pos,description\ncart,,noun,\n'],
    ['empty', 'en,tr,pos,description\n'],
  ])('adds nothing of a file that is %s', async (problem, text) => {
    const fileId = added('terms.csv', text)
    expect(await through('glossary', '/api/setup/glossary', { from: 'file', fileId })).toMatchObject({ state: 'failed', problem })
    expect(glossaryCount('tr') ?? 0).toBe(0)
    expect(wizard().locales.tr?.confirmed ?? []).toEqual([])
  })

  it('takes a file by an id only, and only one of the right kind', async () => {
    expect((await ask('POST', '/api/setup/glossary', { from: 'file', fileId: '/etc/passwd' })).status).toBe(404)
    expect((await ask('POST', '/api/setup/glossary', { from: 'file', fileId: added('a.po', 'x') })).status).toBe(400)
    expect((await ask('POST', '/api/setup/glossary', { from: 'https://example.com' })).status).toBe(400)
  })

  it('needs a locale', async () => {
    saveConfig({ defaultLocale: 'nowhere' })
    expect(await ask('POST', '/api/setup/glossary', { from: 'wporg' })).toMatchObject({ status: 409, value: { message: 'Choose your locale first.' } })
  })
})

describe('the memory', () => {
  const withMemory = (patch: Partial<Services> = {}) =>
    start({
      dataClient: { ...services.dataClient, manifest: vi.fn(async () => manifestWith({ tm: [tmEntry()] })) },
      planTmFetch: async (locale) => ({ locale, entry: tmEntry(), existing: 0, summary: [] }),
      ...patch,
    })

  it('says what is published, and asks the network once', async () => {
    await withMemory()
    for (let i = 0; i < 3; i++) {
      expect((await ask<PublishedAnswer>('GET', '/api/setup/published')).value).toEqual({
        answered: true, rules: 'none', maintainers: [], memory: { strings: 1002, projects: 1, bytes: 100_454, builtAt: '2026-10-15T00:00:00Z' },
      })
    }
    expect(services.dataClient.manifest).toHaveBeenCalledTimes(1)
    expect((await ask<SetupAnswer>('GET', '/api/setup')).value.setup.steps.memory).toBe('missing')
  })

  it('says when nobody answers, asks again then, and leaves the step open', async () => {
    const manifest = vi.fn(async () => { throw new Error('GET https://x failed: no') })
    await start({ dataClient: { ...services.dataClient, manifest } })
    expect((await ask('GET', '/api/setup/published')).value).toEqual({ answered: false })
    await ask('GET', '/api/setup/published')
    expect(manifest).toHaveBeenCalledTimes(2)
    expect((await ask<SetupAnswer>('GET', '/api/setup')).value.setup.steps.memory).toBe('unknown')
  })

  // The import has the only thread, and waits for nothing but its listener.
  it('answers others while it goes', async () => {
    let isAnswered = false
    await withMemory({
      runTmFetch: async (_plan, _client, { onProgress } = {}) => {
        void works().then(() => (isAnswered = true))
        for (let done = 1; done <= 20_000 && !isAnswered; done++) await onProgress?.({ phase: 'importing', done, total: 20_000 })
        const added = isAnswered ? 1 : 0
        return { units: 1, added, present: 0, projects: 1, ms: 1 }
      },
    })
    expect(await through('memory', '/api/setup/memory', { from: 'published' })).toMatchObject({ added: 1 })
  })

  it('counts while it goes', async () => {
    const seen: unknown[] = []
    await withMemory({
      runTmFetch: async (_plan, _client, { onProgress } = {}) => {
        await onProgress?.({ phase: 'downloading' })
        for (const done of [5000, 8000]) {
          await onProgress?.({ phase: 'importing', done, total: 8000 })
          seen.push((await works()).memory)
        }
        return { units: 8000, added: 7000, present: 1000, projects: 3, ms: 1 }
      },
    })
    expect(await through('memory', '/api/setup/memory', { from: 'published' })).toEqual({
      locale: 'tr', from: 'published', startedAt: expect.any(Number), state: 'done', strings: 8000, added: 7000,
    })
    expect(seen).toMatchObject([{ state: 'running', done: 5000, total: 8000 }, { state: 'running', done: 8000, total: 8000 }])
    expect(wizard().locales.tr?.confirmed).toEqual(['memory'])
  })

  it('belongs to the locale it was started for', async () => {
    const run = held<{ units: number; added: number; present: number; projects: number; ms: number }>()
    await withMemory({ runTmFetch: () => run.promise })
    await ask('POST', '/api/setup/memory', { from: 'published' })
    await ask('PUT', '/api/locale', { locale: 'de' })
    run.end({ units: 1, added: 1, present: 0, projects: 1, ms: 1 })
    await vi.waitFor(async () => expect((await works()).memory).toMatchObject({ state: 'done', locale: 'tr' }))
    expect(wizard().locales.tr?.confirmed).toEqual(['memory'])
    expect(wizard().locales.de?.confirmed ?? []).toEqual([])
  })

  const TMX = (lang: string) => `<?xml version="1.0"?><tmx version="1.4"><header srclang="en"/><body><tu><tuv xml:lang="en"><seg>Save</seg></tuv><tuv xml:lang="${lang}"><seg>Kaydet</seg></tuv></tu></body></tmx>`
  const PO = (lang: string) => `msgid ""\nmsgstr ""\n"Language: ${lang}\\n"\n"Content-Type: text/plain; charset=UTF-8\\n"\n\nmsgid "Save"\nmsgstr "Kaydet"\n`

  it.each([['m.tmx', TMX('tr')], ['m.po', PO('tr')]])('comes from a file of the person: %s', async (name, text) => {
    await start({ importTmx, memoryCount })
    expect(await through('memory', '/api/setup/memory', { from: 'file', fileId: added(name, text) })).toMatchObject({ state: 'done', strings: 1 })
    expect((await ask<SetupAnswer>('GET', '/api/setup')).value.memoryStrings).toBe(1)
  })

  it.each([
    ['empty', 'm.tmx', TMX('de')],
    ['other-locale', 'm.po', PO('de')],
    ['unreadable', 'm.tmx', 'not one'],
    ['unreadable', 'm.tmx', '<tmx><header>'],
  ])('takes nothing of a file that is %s: %s', async (problem, name, text) => {
    await start({ importTmx, memoryCount })
    expect(await through('memory', '/api/setup/memory', { from: 'file', fileId: added(name, text) })).toMatchObject({ state: 'failed', problem })
    expect(memoryCount('tr') ?? 0).toBe(0)
    expect(said).not.toContain(visibleDir())
  })

  it('is done for a person who does not want it', async () => {
    await withMemory()
    await ask('GET', '/api/setup/published')
    expect((await ask<SetupAnswer>('POST', '/api/setup/skip', { step: 'memory' })).value.setup.steps.memory).toBe('done')
    expect(wizard().locales.tr?.skipped).toEqual(['memory'])
    expect((await ask('POST', '/api/setup/skip', { step: 'locale' })).status).toBe(400)
  })
})

describe('the rules', () => {
  const plan = (state: 'new' | 'changed') => vi.fn(async (locale: string) => ({ locale, path: 'x', entry: rulesEntry(), text: '', state, summary: [] }))

  it.each([['new', 1], ['changed', 0]] as const)('are written when the plan is %s: %i time', async (state, times) => {
    await start({ planRulesFetch: plan(state) })
    expect(await through('rules', '/api/setup/rules')).toMatchObject({ state: 'done', locale: 'tr' })
    expect(services.writeRulesFetch).toHaveBeenCalledTimes(times)
  })

  it('say who looks after them', async () => {
    await start({ dataClient: { ...services.dataClient, manifest: async () => manifestWith({ rules: [rulesEntry({ maintainers: ['somebody'] })] }) } })
    expect((await ask('GET', '/api/setup/published')).value).toMatchObject({ rules: rulesEntry().status, maintainers: ['somebody'] })
  })
})

it('remembers the end, and the answer about the totals', async () => {
  expect((await ask<SetupAnswer>('POST', '/api/setup/finish', {})).value.setup.finished).toBe(true)
  expect(wizard().dismissed).toBe(true)
  expect((await ask('PUT', '/api/setup/usage', { share: 'yes' })).status).toBe(400)
  expect((await ask<SetupAnswer>('PUT', '/api/setup/usage', { share: false })).value.usageAnswered).toBe(true)
  expect(loadConfig().usageStats).toBe(false)
})

// Made by the engine itself, so that a message with new words fails here.
describe('what the engine refuses, by its name', () => {
  const failing = (work: () => Promise<unknown>) => work().then(() => 'no failure', problemOf)
  const publish = async (manifest: unknown, files: Record<string, string> = {}) => {
    site = await serve({ '/index.json': bytes(JSON.stringify(manifest)), ...Object.fromEntries(Object.entries(files).map(([path, text]) => [path, bytes(text)])) })
    vi.stubEnv('POLYGLOTS_DATA_URL', site.url('/index.json'))
  }
  const memory = () => planTmFetch('tr', dataClient)
  const rules = () => planRulesFetch('tr', dataClient)

  it('a glossary that is not there, and a site that does not answer', async () => {
    expect(await failing(() => syncGlossary({ locale: 'tr', fetch: async () => '<html>' }))).toBe('nothing-there')
    expect(await failing(() => syncGlossary({ locale: 'tr', fetch: async () => { throw new Error('GET https://t.w.o/ failed: 404 Not Found') } }))).toBe('nothing-there')
    for (const words of ['GET https://t.w.o/ failed: 503 no', 'GET https://t.w.o/ timed out after 20000ms']) {
      expect(await failing(() => syncGlossary({ locale: 'tr', fetch: async () => { throw new Error(words) } }))).toBe('no-answer')
    }
    expect(problemOf(new TypeError('fetch failed'))).toBe('no-answer')
  })

  it('a manifest that lists none, is too new, or is none', async () => {
    await publish(manifestWith())
    expect(await failing(memory)).toBe('nothing-there')
    await site!.close()
    await publish({ schema: 99 })
    expect(await failing(memory)).toBe('too-new')
    await site!.close()
    await publish('nonsense')
    expect(await failing(memory)).toBe('unreadable')
    await site!.close()
    expect(await failing(memory)).toBe('no-answer')
    site = undefined
  })

  it('rules that need a newer polyglots, or are not what was published', async () => {
    await publish(manifestWith({ rules: [rulesEntry({ minPolyglots: '99.0.0' })] }))
    expect(await failing(rules)).toBe('too-new')
    await site!.close()
    await publish(manifestWith({ rules: [rulesEntry({ url: 'http://127.0.0.1:9/x' })] }))
    expect(await failing(rules)).toBe('no-answer')
  })

  it('a disk that is full, and what nobody has thought of', () => {
    expect(problemOf(Object.assign(new Error('ENOSPC: no space'), { code: 'ENOSPC' }))).toBe('disk')
    expect(problemOf(Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }))).toBe('disk')
    expect(problemOf(new Error('polyglots does not know'))).toBe('unknown')
    expect(problemOf(undefined)).toBe('unknown')
  })
})
