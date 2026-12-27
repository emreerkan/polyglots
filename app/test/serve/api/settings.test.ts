import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadConfig, loadSecrets, saveConfig, saveSecret } from '../../../src/config.js'
import { configDir, configFile, dataDir, secretsFile, visibleDir } from '../../../src/paths.js'
import { starterTemplate, templateFile } from '../../../src/reply/templates.js'
import type { FolderList, TemplateList } from '../../../src/serve/api-types.js'
import type { Services } from '../../../src/serve/services.js'
import { loadTuiState } from '../../../src/tui/state.js'
import { own, send } from '../helpers.js'
import { fakeServices, startApi, type Api } from '../services.js'

let api: Api
let told: string[]
const errors: string[] = []

async function start(patch: Partial<Services> = {}): Promise<Services> {
  const services = fakeServices({ loadConfig, saveConfig, ...patch })
  told = []
  services.changes.subscribe((what) => told.push(what))
  api = await startApi(services, (err) => errors.push(err.stack ?? err.message))
  return services
}

beforeEach(() => {
  errors.length = 0
  vi.stubEnv('DEEPL_API_KEY', '')
  vi.stubEnv('OPENAI_API_KEY', '')
  vi.stubEnv('DO_NOT_TRACK', '')
})
afterEach(async () => {
  await api?.server.close()
  vi.unstubAllEnvs()
})

async function ask(method: string, path: string, body?: unknown): Promise<{ status: number; value: any; text: string }> {
  const res = await send(api.port, path, { method, headers: { ...own(api.port), ...api.headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: res.status, value: JSON.parse(res.body), text: res.body }
}
const put = (values: unknown) => ask('PUT', '/api/settings', values)

// What a person who never opens a terminal cannot follow (N-60).
const COMMAND = /polyglots (review|translate|fetch|setup|config|serve|rules|tm|glossary|template|locale|doctor|models|stats|split|lint|usage-stats)\b|config set|--[a-z]|defaultLocale|reviewProvider|batchSize/

describe('GET /api/settings', () => {
  it('says what is set, and nothing of a locale before there is one', async () => {
    await start()
    const { value } = await ask('GET', '/api/settings')
    expect(value).toEqual({
      reviewProvider: 'claude', codexEffort: '', efforts: expect.arrayContaining(['low', 'high']), defaultDraftEngine: 'deepl', batchSize: 25,
      consistencyTtlDays: 30, wporgUsername: '', usageStats: false, problemReports: 'ask', updateCheck: true, autoSyncGlossary: false, debug: false,
      startAtSignIn: false, keys: { DEEPL_API_KEY: 'missing', OPENAI_API_KEY: 'missing' },
    })
  })

  it('has the locale as its id, though the config was written by hand', async () => {
    saveConfig({ defaultLocale: 'tr_TR', codex: { model: 'gpt-5', effort: 'low' } })
    await start()
    expect((await ask('GET', '/api/settings')).value).toMatchObject({ defaultLocale: 'tr', codexModel: 'gpt-5', codexEffort: 'low' })
  })

  it('says what the size of a batch comes to for the reviewer', async () => {
    saveConfig({ reviewProvider: 'local', batchSize: 500 })
    await start()
    expect((await ask('GET', '/api/settings')).value.batchLimit).toBeLessThan(500)
    saveConfig({ reviewProvider: 'antigravity', batchSize: 10 })
    const { value } = await ask('GET', '/api/settings')
    expect(value).toMatchObject({ batchAdvised: 25 })
    expect(value).not.toHaveProperty('batchLimit')
  })
})

describe('PUT /api/settings', () => {
  it('saves each of them, tells the pages once, and answers what is set now', async () => {
    await start()
    const values = {
      defaultLocale: 'de/formal', reviewProvider: 'codex', codexEffort: 'high', defaultDraftEngine: 'openai', batchSize: 100, consistencyTtlDays: 0,
      wporgUsername: 'some-one', usageStats: true, problemReports: 'never', updateCheck: false, autoSyncGlossary: true, debug: true, startAtSignIn: true,
    }
    const { status, value } = await put(values)
    expect(status).toBe(200)
    expect(value).toMatchObject(values)
    const { codexEffort, ...rest } = values
    expect(loadConfig()).toMatchObject({ ...rest, codex: { effort: codexEffort } })
    expect(told).toEqual(['settings'])
  })

  it('leaves the effort to the agent again, and keeps the model beside it', async () => {
    saveConfig({ codex: { model: 'gpt-5', effort: 'low' } })
    await start()
    await put({ codexEffort: '' })
    expect(loadConfig().codex).toEqual({ model: 'gpt-5' })
  })

  it.each([
    ['defaultLocale', 'xx-nope'], ['defaultLocale', ''], ['reviewProvider', 'gemini'], ['codexEffort', 'huge'], ['defaultDraftEngine', 'google'],
    ['batchSize', 0], ['batchSize', -5], ['batchSize', 2.5], ['batchSize', 1e21], ['batchSize', 9_999_999_999_999_998], ['batchSize', null], ['consistencyTtlDays', -1], ['wporgUsername', 'a b'],
    ['wporgUsername', '"><script>'], ['usageStats', 'maybe'], ['usageStats', 1], ['problemReports', 'always'], ['updateCheck', []], ['debug', {}],
    ['startAtSignIn', 'on'], ['batchSize', '50'],
  ])('refuses %s: %j, in words for a person, and saves nothing', async (name, given) => {
    const setStartAtSignIn = vi.fn(async () => {})
    await start({ setStartAtSignIn })
    const { status, value } = await put({ debug: true, startAtSignIn: true, [name]: given })
    expect(status).toBe(400)
    expect(value.message).not.toMatch(COMMAND)
    expect(existsSync(configFile())).toBe(false)
    expect(setStartAtSignIn).not.toHaveBeenCalled()
    expect(told).toEqual([])
  })

  it.each([[{ fetchDir: '/etc' }], [{ codexModel: '--evil' }], [{ __proto__x: 1 }], [{ constructor: 'x' }], [{}], [[]], ['x'], [null]])('refuses %j, which is no setting of the page', async (body) => {
    await start()
    expect((await put(body)).status).toBe(400)
    expect(existsSync(configFile())).toBe(false)
  })

  it('puts the locale that was left among the recent ones, as the terminal app does', async () => {
    saveConfig({ defaultLocale: 'tr' })
    const services = await start({ loadTuiState })
    const saved = vi.mocked(services.saveTuiState)
    await put({ defaultLocale: 'de' })
    expect(saved.mock.calls[0]![0].recentLocales).toEqual(['de', 'tr'])
  })

  it('writes the login item first, and leaves the switch as it was when that fails', async () => {
    await start({ setStartAtSignIn: async () => { throw new Error('no folder for it') } })
    const { status, value } = await put({ startAtSignIn: true })
    expect([status, value.message]).toEqual([500, 'no folder for it'])
    expect(loadConfig().startAtSignIn).toBeUndefined()
  })

  it('says that the file itself is broken when it is', async () => {
    mkdirSync(dirname(configFile()), { recursive: true })
    writeFileSync(configFile(), '{')
    await start()
    const { status, value } = await put({ debug: true })
    expect(status).toBe(409)
    expect(value.message).toContain(configFile())
    expect(readFileSync(configFile(), 'utf8')).toBe('{')
  })
})

it('has every locale, by an id that can be saved', async () => {
  await start()
  const { value } = await ask('GET', '/api/settings/locales')
  expect(value.length).toBeGreaterThan(150)
  expect(value).toContainEqual({ id: 'nl/formal', name: 'Dutch (formal)' })
  expect(value).toContainEqual({ id: 'tr', name: 'Turkish' })
})

describe('the API keys', () => {
  const KEY = 'sk-very-secret-0123456789abcdef'

  it('saves, replaces and removes one, and says only that it is there', async () => {
    await start({ loadSecrets, saveSecret })
    const path = '/api/settings/keys/DEEPL_API_KEY'
    expect((await ask('PUT', path, { value: `  ${KEY}\n` })).value.keys).toEqual({ DEEPL_API_KEY: 'saved', OPENAI_API_KEY: 'missing' })
    expect(loadSecrets().DEEPL_API_KEY).toBe(KEY)
    await ask('PUT', path, { value: 'another' })
    expect(loadSecrets().DEEPL_API_KEY).toBe('another')
    expect((await ask('DELETE', path)).value.keys.DEEPL_API_KEY).toBe('missing')
    expect(loadSecrets().DEEPL_API_KEY).toBeUndefined()
    expect(readFileSync(secretsFile(), 'utf8')).not.toContain('another')
    expect(told).toEqual(['settings', 'settings', 'settings'])
  })

  it('says when one comes from the environment', async () => {
    vi.stubEnv('OPENAI_API_KEY', KEY)
    await start({ loadSecrets, saveSecret })
    expect((await ask('GET', '/api/settings')).value.keys.OPENAI_API_KEY).toBe('environment')
  })

  it.each([[{ value: '' }], [{ value: '   ' }], [{ value: 5 }], [{}], [undefined], [{ value: `${KEY}\nX=1` }], [{ value: `${KEY}'"\`` }]])('refuses %j without saying it again', async (body) => {
    await start({ loadSecrets, saveSecret })
    const { status, text } = await ask('PUT', '/api/settings/keys/DEEPL_API_KEY', body)
    expect(status).toBe(400)
    expect(text).not.toContain(KEY)
    expect(loadSecrets()).toEqual({})
  })

  it('knows two names and no other', async () => {
    await start({ loadSecrets, saveSecret })
    for (const name of ['PATH', 'NODE_OPTIONS', 'constructor', KEY]) {
      const { status, text } = await ask('PUT', `/api/settings/keys/${name}`, { value: 'x' })
      expect(status).toBe(404)
      expect(text).not.toContain(KEY)
      expect((await ask('DELETE', `/api/settings/keys/${name}`)).status).toBe(404)
    }
    expect(existsSync(secretsFile())).toBe(false)
  })

  it('still shows the settings when the file with the keys cannot be read', async () => {
    await start({ loadSecrets: () => { throw new Error(`EACCES ${KEY}`) } })
    const { status, value, text } = await ask('GET', '/api/settings')
    expect([status, value.keys]).toEqual([200, { DEEPL_API_KEY: 'unknown', OPENAI_API_KEY: 'unknown' }])
    expect(text).not.toContain(KEY)
  })

  // The one rule that nothing may break: a key goes in and never comes out.
  it('never gives one out, in any answer, event or error', async () => {
    saveConfig({ defaultLocale: 'tr' })
    const other = 'dl-other-secret-fedcba9876543210'
    saveSecret('DEEPL_API_KEY', KEY)
    vi.stubEnv('OPENAI_API_KEY', other)
    await start({ loadSecrets, saveSecret })
    const heard: string[] = []
    const stop = new AbortController()
    const stream = await fetch(`http://127.0.0.1:${api.port}/api/events`, { headers: api.headers, signal: stop.signal })
    const reading = (async () => {
      for await (const chunk of stream.body!) heard.push(Buffer.from(chunk).toString())
    })().catch(() => {})
    const said: string[] = []
    const hear = async (method: string, path: string, body?: unknown) => void said.push((await ask(method, path, body)).text)
    for (const path of ['', '/locales', '/local-model', '/usage', '/folder', '/folders', '/templates', '/about', '/nope']) await hear('GET', `/api/settings${path}`)
    await hear('GET', '/api/system/info')
    await hear('PUT', '/api/settings/keys/DEEPL_API_KEY', { value: KEY })
    await hear('PUT', '/api/settings/keys/DEEPL_API_KEY', { value: `${KEY}\n${KEY}` })
    // Pasted into the wrong field.
    for (const name of ['defaultLocale', 'reviewProvider', 'codexEffort', 'defaultDraftEngine', 'batchSize', 'wporgUsername', 'problemReports', 'debug', KEY]) await hear('PUT', '/api/settings', { [name]: `${KEY} ` })
    await hear('POST', `/api/settings/templates/${KEY}`, { locale: 'tr' })
    await hear('POST', '/api/settings/templates/approved', { locale: KEY })
    await hear('PUT', '/api/settings/folder', { id: KEY })
    await hear('POST', '/api/settings/reveal', { folder: KEY })
    await hear('DELETE', '/api/settings/keys/DEEPL_API_KEY')
    await vi.waitFor(() => expect(heard.join('')).toContain('settings'))
    stop.abort()
    await reading
    expect(said).toHaveLength(26)
    for (const text of [...said, ...heard, ...errors]) {
      expect(text).not.toContain(KEY)
      expect(text).not.toContain(other)
      // Nor a part of it, as the command shows one.
      expect(text).not.toContain(KEY.slice(0, 4))
      expect(text).not.toContain(other.slice(0, 4))
    }
  })
})

describe('GET /api/settings/local-model', () => {
  it('says whether it is there, in no words of the engine', async () => {
    const checkLocalModel = vi.fn(async (target: { baseUrl: string; model: string }) => ({ ...target, state: 'missing' as const, message: 'Run: ollama pull it' }))
    saveConfig({ ollama: { baseUrl: 'http://me:pw@127.0.0.1:1', model: 'qwen3:8b' } })
    await start({ checkLocalModel })
    const { value } = await ask('GET', '/api/settings/local-model')
    expect(value).toEqual({ state: 'missing', model: 'qwen3:8b' })
    expect(checkLocalModel).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ollama', model: 'qwen3:8b' }))
  })

  it('asks nobody when the config names none', async () => {
    const checkLocalModel = vi.fn()
    saveConfig({ localServerKind: 'openai-compatible' })
    await start({ checkLocalModel })
    expect((await ask('GET', '/api/settings/local-model')).value).toEqual({ state: 'none' })
    expect(checkLocalModel).not.toHaveBeenCalled()
  })
})

describe('GET /api/settings/usage', () => {
  it('has what would be sent, and makes no id for it', async () => {
    await start()
    const { value } = await ask('GET', '/api/settings/usage')
    expect(value.status).toBe('unanswered')
    expect(JSON.parse(value.payload)).toHaveProperty('version')
  })

  it('says when the environment goes before the switch', async () => {
    saveConfig({ usageStats: true })
    vi.stubEnv('DO_NOT_TRACK', '1')
    await start()
    expect((await ask('GET', '/api/settings/usage')).value.status).toBe('do-not-track')
  })
})

describe('the folder for the files', () => {
  const home = () => realpathSync.native(dirname(visibleDir()))
  const list = async (id?: string): Promise<FolderList> => (await ask('GET', `/api/settings/folders${id === undefined ? '' : `?in=${encodeURIComponent(id)}`}`)).value
  const inside = async (name: string): Promise<string> => (await list()).folders.find((f) => f.name === name)!.id

  it('is chosen by walking from the home folder, by ids', async () => {
    mkdirSync(join(home(), 'Work', 'po files'), { recursive: true })
    mkdirSync(join(home(), '.ssh'))
    writeFileSync(join(home(), 'a file'), '')
    await start()
    const top = await list()
    expect(top.path).toBe(home())
    expect(top).not.toHaveProperty('parent')
    expect(top.folders.map((f) => f.name)).toContain('Work')
    expect(top.folders.map((f) => f.name)).not.toContain('.ssh')
    expect(top.folders.map((f) => f.name)).not.toContain('a file')
    const work = await list(await inside('Work'))
    expect(work.parent).toBe(top.id)
    const { status, value } = await ask('PUT', '/api/settings/folder', { id: work.folders[0]!.id })
    expect([status, value]).toEqual([200, { path: join(home(), 'Work', 'po files'), isDefault: false }])
    expect(loadConfig().fetchDir).toBe(join(home(), 'Work', 'po files'))
    expect(told).toEqual(['settings'])
    expect((await ask('GET', '/api/system/info')).value.workingFolder).toBe(join(home(), 'Work', 'po files'))
  })

  it('goes back to the usual one', async () => {
    saveConfig({ fetchDir: join(home(), 'Work') })
    await start()
    expect((await ask('GET', '/api/settings/folder')).value).toEqual({ path: join(home(), 'Work'), isDefault: false })
    expect((await ask('DELETE', '/api/settings/folder')).value).toEqual({ path: visibleDir(), isDefault: true })
    expect(loadConfig().fetchDir).toBeUndefined()
    expect(told).toEqual(['settings'])
  })

  it.each(['/etc', '~', '..', '', 'nope', 7, null, { a: 1 }])('takes no path and nothing it did not give out: %j', async (id) => {
    await start()
    expect((await ask('PUT', '/api/settings/folder', { id })).status).toBe(404)
    if (typeof id === 'string' && id !== '') expect((await ask('GET', `/api/settings/folders?in=${encodeURIComponent(id)}`)).status).toBe(404)
    expect(existsSync(configFile())).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('lists no link, and does not follow one that took the place of a folder', async () => {
    mkdirSync(join(home(), 'Work'))
    symlinkSync('/', join(home(), 'all'))
    await start()
    const id = await inside('Work')
    expect((await list()).folders.map((f) => f.name)).not.toContain('all')
    const { rmdirSync } = await import('node:fs')
    rmdirSync(join(home(), 'Work'))
    symlinkSync('/etc', join(home(), 'Work'))
    expect((await ask('GET', `/api/settings/folders?in=${id}`)).status).toBe(404)
    expect((await ask('PUT', '/api/settings/folder', { id })).status).toBe(404)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('refuses one that nothing can be saved in', async () => {
    mkdirSync(join(home(), 'Closed'), { mode: 0o500 })
    await start()
    const { status, value } = await ask('PUT', '/api/settings/folder', { id: await inside('Closed') })
    expect(status).toBe(400)
    expect(value.message).toContain('Closed')
    expect(existsSync(configFile())).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('refuses a name that the config would change', async () => {
    mkdirSync(join(home(), 'ends with a space '))
    await start()
    expect((await ask('PUT', '/api/settings/folder', { id: await inside('ends with a space ') })).status).toBe(400)
  })
})

describe('the reply templates', () => {
  const list = async (): Promise<TemplateList> => (await ask('GET', '/api/settings/templates')).value
  const at = (name: string) => `/api/settings/templates/${encodeURIComponent(name)}`

  it('are none without a locale', async () => {
    await start()
    expect(await list()).toEqual({ templates: [], starters: [] })
    expect((await ask('POST', at('approved'), { locale: 'tr' })).status).toBe(409)
  })

  it('are made from a starter, edited, put back and removed', async () => {
    saveConfig({ defaultLocale: 'tr' })
    await start()
    expect(await list()).toEqual({ locale: 'tr', templates: [], starters: ['approved', 'declined'] })
    const made = (await ask('POST', at('declined'), { locale: 'tr' })).value as TemplateList
    expect(made.starters).toEqual(['approved'])
    expect(made.templates[0]).toMatchObject({ name: 'declined', text: starterTemplate('tr', 'declined'), isStarter: true })

    const text = 'Merhaba @{username} {temiz|sorunlu}\n{results}'
    const [edited] = ((await ask('PUT', at('declined'), { locale: 'tr', text })).value as TemplateList).templates
    expect(edited).toMatchObject({ text, isStarter: false, clean: 'Merhaba @requester temiz' })
    expect(edited!.withProblems).toMatch(/^Merhaba @requester sorunlu\nI fixed 3/)
    expect(readFileSync(templateFile('tr', 'declined'), 'utf8')).toBe(text)

    const reset = (await ask('POST', `${at('declined')}/reset`, { locale: 'tr' })).value as TemplateList
    expect(reset.templates[0]).toMatchObject({ text: starterTemplate('tr', 'declined'), isStarter: true })
    const removed = await ask('DELETE', `${at('declined')}?locale=tr`)
    expect(removed.value).toEqual({ locale: 'tr', templates: [], starters: ['approved', 'declined'] })
    expect(told).toEqual(['settings', 'settings', 'settings', 'settings'])
  })

  it('never writes over one that is there with a new one', async () => {
    saveConfig({ defaultLocale: 'tr' })
    await start()
    await ask('POST', at('approved'), { locale: 'tr' })
    await ask('PUT', at('approved'), { locale: 'tr', text: 'mine' })
    const { status, value } = await ask('POST', at('approved'), { locale: 'tr' })
    expect(status).toBe(409)
    expect(value.message).not.toMatch(COMMAND)
    expect(readFileSync(templateFile('tr', 'approved'), 'utf8')).toBe('mine')
  })

  it('keeps one with a name of the person\'s own', async () => {
    saveConfig({ defaultLocale: 'tr' })
    mkdirSync(dirname(templateFile('tr', 'later')), { recursive: true })
    writeFileSync(templateFile('tr', 'later'), 'Sonra')
    await start()
    expect((await ask('PUT', at('later'), { locale: 'tr', text: 'Daha sonra' })).status).toBe(200)
    expect(readFileSync(templateFile('tr', 'later'), 'utf8')).toBe('Daha sonra')
  })

  it('takes a name it gave out, and no other', async () => {
    saveConfig({ defaultLocale: 'tr' })
    await start()
    for (const name of ['../../config', 'nul', 'mine', '.approved', 'approved.txt', '..']) {
      for (const [method, path] of [['POST', at(name)], ['PUT', at(name)], ['POST', `${at(name)}/reset`], ['DELETE', `${at(name)}?locale=tr`]] as const) {
        expect([method, name, (await ask(method, path, method === 'DELETE' ? undefined : { locale: 'tr', text: 'x' })).status]).toEqual([method, name, 404])
      }
    }
    expect((await ask('PUT', at('approved'), { locale: 'tr', text: 'x' })).status).toBe(404)
    expect(existsSync(join(configDir(), 'templates'))).toBe(false)
  })

  it('refuses a change that was made for another locale, or without a text', async () => {
    saveConfig({ defaultLocale: 'tr' })
    await start()
    await ask('POST', at('approved'), { locale: 'tr' })
    saveConfig({ defaultLocale: 'de' })
    expect((await ask('PUT', at('approved'), { locale: 'tr', text: 'x' })).status).toBe(409)
    expect((await ask('DELETE', `${at('approved')}?locale=tr`)).status).toBe(409)
    saveConfig({ defaultLocale: 'tr' })
    expect((await ask('PUT', at('approved'), { locale: 'tr' })).status).toBe(400)
    expect(readFileSync(templateFile('tr', 'approved'), 'utf8')).toBe(starterTemplate('tr', 'approved'))
  })
})

describe('About', () => {
  it('says the version and where things are', async () => {
    await start()
    expect((await ask('GET', '/api/settings/about')).value).toEqual({ version: '9.9.9', settingsFolder: configDir(), dataFolder: dataDir() })
  })

  it('opens a folder of three, and no path', async () => {
    const openInBrowser = vi.fn(async () => true)
    await start({ openInBrowser })
    mkdirSync(configDir(), { recursive: true })
    expect((await ask('POST', '/api/settings/reveal', { folder: 'settings' })).value).toEqual({ opened: true })
    expect((await ask('POST', '/api/settings/reveal', { folder: 'files' })).value).toEqual({ opened: true })
    expect(openInBrowser.mock.calls).toEqual([[pathToFileURL(configDir()).href], [pathToFileURL(visibleDir()).href]])
    for (const folder of ['/etc', 'constructor', undefined, 5]) expect((await ask('POST', '/api/settings/reveal', { folder })).status).toBe(400)
    expect(openInBrowser).toHaveBeenCalledTimes(2)
  })
})

it('names no command in any refusal', async () => {
  await start()
  for (const [method, path, body] of [
    ['PUT', '/api/settings/folder', { id: 'x' }], ['GET', '/api/settings/folders?in=x', undefined], ['POST', '/api/settings/templates/approved', { locale: 'tr' }],
    ['PUT', '/api/settings/keys/X', { value: 'x' }], ['PUT', '/api/settings/keys/DEEPL_API_KEY', { value: '' }], ['POST', '/api/settings/reveal', {}], ['PUT', '/api/settings', {}],
  ] as const) {
    const { status, value } = await ask(method, path, body)
    expect(status).toBeGreaterThanOrEqual(400)
    expect(value.message).not.toMatch(COMMAND)
  }
})
