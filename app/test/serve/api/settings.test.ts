import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentModelList } from '../../../src/agent/models.js'
import { ANTIGRAVITY_MIN_BATCH, antigravitySettingsFile } from '../../../src/agent/providers.js'
import { loadConfig, loadSecrets, saveConfig, saveSecret } from '../../../src/config.js'
import { configDir, configFile, dataDir, secretsFile, visibleDir } from '../../../src/paths.js'
import { starterTemplate, templateFile } from '../../../src/reply/templates.js'
import { isInBundle } from '../../../src/serve/reveal.js'
import type { FolderList, TemplateList } from '../../../src/serve/api-types.js'
import type { Services } from '../../../src/serve/services.js'
import { COMMAND, ENGINE_WORDS } from '../../web/command-words.js'
import { own, send } from '../helpers.js'
import { fakeServices, onMacOS, startApi, type Api } from '../services.js'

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


describe('GET /api/settings', () => {
  it('says what is set', async () => {
    await start()
    const { value } = await ask('GET', '/api/settings')
    expect(value).toEqual({
      reviewProvider: 'claude', claudeModel: '', antigravityModel: '', codexModel: '', codexEffort: '', efforts: expect.arrayContaining(['low', 'high']), defaultDraftEngine: 'deepl', batchSize: 100,
      consistencyTtlDays: 30, wporgUsername: '', usageStats: false, problemReports: 'ask', updateCheck: true, autoSyncGlossary: false, debug: false,
      startAtSignIn: false, keys: { DEEPL_API_KEY: { state: 'missing' }, OPENAI_API_KEY: { state: 'missing' } },
    })
  })

  it('has the model and the effort of ChatGPT', async () => {
    saveConfig({ codex: { model: 'gpt-5', effort: 'low' } })
    await start()
    expect((await ask('GET', '/api/settings')).value).toMatchObject({ codexModel: 'gpt-5', codexEffort: 'low' })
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
      reviewProvider: 'codex', codexEffort: 'high', defaultDraftEngine: 'openai', batchSize: 100, consistencyTtlDays: 0,
      wporgUsername: 'some-one', usageStats: true, problemReports: 'never', updateCheck: false, autoSyncGlossary: true, debug: true, startAtSignIn: true,
    }
    const { status, value } = await put(values)
    expect(status).toBe(200)
    expect(value).toMatchObject(values)
    const { codexEffort, ...rest } = values
    expect(loadConfig()).toMatchObject({ ...rest, codex: { effort: codexEffort } })
    expect(told).toEqual(['settings'])
  })

  // Whoever has chosen no size has the default, which is above the smallest
  // one that is advised for Google, so the choice has nothing to change. The
  // day the default falls below it this fails, and then the choice of Google
  // has to bring a size along.
  // Whether the config file names a size says nothing: every save writes the
  // defaults into it, and the choice of the locale is one.
  it('has a batch size that is enough for Google where the person has chosen none', async () => {
    await start()
    await ask('PUT', '/api/locale', { locale: 'tr' })
    expect(JSON.parse(readFileSync(configFile(), 'utf8'))).toHaveProperty('batchSize')
    const { value } = await put({ reviewProvider: 'antigravity' })
    expect(value.batchSize).toBeGreaterThanOrEqual(ANTIGRAVITY_MIN_BATCH)
    expect(value).not.toHaveProperty('batchAdvised')
  })

  it.each([10, 100])('keeps the batch size of %i that the person has chosen, whichever reviewer comes', async (batchSize) => {
    await start()
    await put({ batchSize })
    for (const reviewProvider of ['antigravity', 'codex', 'claude', 'none']) expect((await put({ reviewProvider })).value.batchSize).toBe(batchSize)
  })

  it('leaves the effort to the agent again, and keeps the model beside it', async () => {
    saveConfig({ codex: { model: 'gpt-5', effort: 'low' } })
    await start()
    await put({ codexEffort: '' })
    expect(loadConfig().codex).toEqual({ model: 'gpt-5' })
  })

  it.each([
    ['reviewProvider', 'gemini'], ['codexEffort', 'huge'], ['defaultDraftEngine', 'google'],
    ['batchSize', 0], ['batchSize', -5], ['batchSize', 2.5], ['batchSize', 1e21], ['batchSize', 9_999_999_999_999_998], ['batchSize', null], ['consistencyTtlDays', -1], ['wporgUsername', 'a b'],
    ['wporgUsername', '"><script>'], ['usageStats', 'maybe'], ['usageStats', 1], ['problemReports', 'always'], ['updateCheck', []], ['debug', {}],
    ['startAtSignIn', 'on'], ['batchSize', '50'],
  ])('refuses %s: %j, in words for a person, and saves nothing', async (name, given) => {
    const setStartAtSignIn = vi.fn(async () => {})
    await start({ setStartAtSignIn })
    const { status, value } = await put({ debug: true, startAtSignIn: true, [name]: given })
    expect(status).toBe(400)
    expect(value.message).not.toMatch(COMMAND)
    expect(value.message).not.toMatch(ENGINE_WORDS)
    expect(existsSync(configFile())).toBe(false)
    expect(setStartAtSignIn).not.toHaveBeenCalled()
    expect(told).toEqual([])
  })

  // The locale has a route of its own, which Setup and Settings share: api/locales.ts.
  it.each([[{ fetchDir: '/etc' }], [{ defaultLocale: 'tr' }], [{ codexModel: '--evil' }], [{ __proto__x: 1 }], [{ constructor: 'x' }], [{}], [[]], ['x'], [null]])('refuses %j, which is no setting of the page', async (body) => {
    await start()
    expect((await put(body)).status).toBe(400)
    expect(existsSync(configFile())).toBe(false)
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
    expect([status, value.message]).toEqual([409, `The file with your settings has a mistake in it: ${configFile()}`])
    expect(readFileSync(configFile(), 'utf8')).toBe('{')
  })
})

it('has no list of locales of its own', async () => {
  await start()
  expect((await ask('GET', '/api/settings/locales')).status).toBe(404)
})

describe('the API keys', () => {
  const KEY = 'sk-very-secret-0123456789abcdef'

  it('saves, replaces and removes one, and says that it is there and how it begins', async () => {
    await start({ loadSecrets, saveSecret })
    const path = '/api/settings/keys/DEEPL_API_KEY'
    expect((await ask('PUT', path, { value: `  ${KEY}\n` })).value.keys).toEqual({ DEEPL_API_KEY: { state: 'saved', hint: 'sk-…' }, OPENAI_API_KEY: { state: 'missing' } })
    expect(loadSecrets().DEEPL_API_KEY).toBe(KEY)
    // Too short to show any of it.
    expect((await ask('PUT', path, { value: 'another' })).value.keys.DEEPL_API_KEY).toEqual({ state: 'saved' })
    expect(loadSecrets().DEEPL_API_KEY).toBe('another')
    expect((await ask('DELETE', path)).value.keys.DEEPL_API_KEY).toEqual({ state: 'missing' })
    expect(loadSecrets().DEEPL_API_KEY).toBeUndefined()
    expect(readFileSync(secretsFile(), 'utf8')).not.toContain('another')
    expect(told).toEqual(['settings', 'settings', 'settings'])
  })

  it('says when one comes from the environment', async () => {
    vi.stubEnv('OPENAI_API_KEY', KEY)
    await start({ loadSecrets, saveSecret })
    expect((await ask('GET', '/api/settings')).value.keys.OPENAI_API_KEY).toEqual({ state: 'environment', hint: 'sk-…cdef' })
  })

  it.each([[{ value: '' }], [{ value: '   ' }], [{ value: 5 }], [{}], [undefined], [{ value: `${KEY}\nX=1` }], [{ value: `${KEY}'"\`` }], [{ value: `my key is ${KEY}` }], [{ value: KEY.repeat(10) }]])('refuses %j without saying it again', async (body) => {
    await start({ loadSecrets, saveSecret })
    const { status, text } = await ask('PUT', '/api/settings/keys/DEEPL_API_KEY', body)
    expect(status).toBe(400)
    expect(text).not.toContain(KEY)
    expect(loadSecrets()).toEqual({})
  })

  it('takes none for a user name, whether it is saved, hidden by the environment, or only looks like one', async () => {
    saveSecret('DEEPL_API_KEY', 'abc-in-the-file')
    vi.stubEnv('DEEPL_API_KEY', 'abc-in-the-environment')
    await start({ loadSecrets, saveSecret })
    for (const wporgUsername of ['abc-in-the-file', 'abc-in-the-environment', 'sk-not-saved-yet']) {
      const { status, text } = await put({ wporgUsername })
      expect([wporgUsername, status]).toEqual([wporgUsername, 400])
      expect(text).not.toContain(wporgUsername)
    }
    expect(loadConfig().wporgUsername).toBe('')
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
    expect([status, value.keys]).toEqual([200, { DEEPL_API_KEY: { state: 'unknown' }, OPENAI_API_KEY: { state: 'unknown' } }])
    expect(text).not.toContain(KEY)
  })

  // The one rule that nothing may break: a key goes in and never comes out. The
  // one exception has a name, `hint`, and a place, `keys` in the settings.
  it('never gives one out, in any answer, event or error', async () => {
    saveConfig({ defaultLocale: 'tr', ollama: { baseUrl: 'http://me:pw-4f9a@127.0.0.1:1', model: 'm' } })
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
    // Whatever is written down of a request, for the one who reads the log.
    const logged: string[] = []
    const keep = (...args: unknown[]): boolean => (logged.push(args.map(String).join(' ')), true)
    for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, name).mockImplementation(keep)
    vi.spyOn(process.stdout, 'write').mockImplementation(keep)
    vi.spyOn(process.stderr, 'write').mockImplementation(keep)
    const said: string[] = []
    // The settings themselves, and what a change of one or of a key answers.
    const HAS_KEYS = /^\/api\/settings(\/keys\/[^/]+)?$/
    const hear = async (method: string, path: string, body?: unknown) => {
      const { text } = await ask(method, path, body)
      said.push(HAS_KEYS.test(path) ? withoutHints(text) : text)
    }
    const hints: unknown[] = []
    /** An answer without the hints in the one place where they may be. */
    const withoutHints = (text: string): string => {
      const value = JSON.parse(text) as { keys?: Record<string, { hint?: string }> }
      for (const state of Object.values(value.keys ?? {})) {
        if (state.hint !== undefined) hints.push(state.hint)
        delete state.hint
      }
      return JSON.stringify(value)
    }
    for (const path of ['', '/local-model', '/usage', '/folder', '/folders', '/templates', '/about', '/nope']) await hear('GET', `/api/settings${path}`)
    await hear('GET', '/api/system/info')
    await hear('GET', '/api/locales')
    // The setup knows that there is a key and gets no hint of its own.
    await hear('GET', '/api/setup')
    await hear('PUT', '/api/locale', { locale: `${KEY} ` })
    await hear('PUT', '/api/settings/keys/DEEPL_API_KEY', { value: KEY })
    await hear('PUT', '/api/settings/keys/DEEPL_API_KEY', { value: `${KEY}\n${KEY}` })
    // Pasted into the wrong field.
    for (const name of ['defaultLocale', 'reviewProvider', 'codexEffort', 'defaultDraftEngine', 'batchSize', 'wporgUsername', 'problemReports', 'debug', KEY]) await hear('PUT', '/api/settings', { [name]: `${KEY} ` })
    await hear('POST', `/api/settings/templates/${KEY}`, { locale: 'tr' })
    await hear('POST', '/api/settings/templates/approved', { locale: KEY })
    await hear('POST', '/api/settings/templates/approved', { locale: 'tr' })
    await hear('PUT', '/api/settings/templates/approved', { locale: 'tr', text: 'mine' })
    await hear('POST', '/api/settings/templates/approved/reset', { locale: 'tr' })
    await hear('DELETE', '/api/settings/templates/approved?locale=tr')
    await hear('PUT', '/api/settings/folder', { id: KEY })
    await hear('DELETE', '/api/settings/folder')
    await hear('POST', '/api/settings/reveal', { folder: 'settings' })
    expect(JSON.parse(said.at(-1)!)).toEqual({ opened: true })
    await hear('POST', '/api/settings/reveal', { folder: KEY })
    await hear('DELETE', '/api/settings/keys/DEEPL_API_KEY')
    await vi.waitFor(() => expect(heard.join('')).toContain('settings'))
    stop.abort()
    await reading
    expect(said).toHaveLength(34)
    vi.restoreAllMocks()
    // The files too: the run logs and the rest of what polyglots keeps.
    const kept = existsSync(dataDir()) ? readdirSync(dataDir(), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), 'latin1')) : []
    for (const text of [...said, ...heard, ...errors, ...logged, ...kept]) {
      expect(text).not.toContain(KEY)
      expect(text).not.toContain(other)
      expect(text).not.toContain('pw-4f9a')
      // Nor a part of it, as the command shows one.
      expect(text).not.toContain(KEY.slice(0, 4))
      expect(text).not.toContain(other.slice(0, 4))
      for (const end of [KEY.slice(-4), other.slice(-4), '…']) expect(text).not.toContain(end)
    }
    // DeepL's by its beginning alone, and the other by both ends.
    expect(new Set(hints)).toEqual(new Set(['sk-…', 'dl-…3210']))
  })
})

// Node quotes the file in what it says of broken JSON, and a key can have been
// typed into the wrong one of the two files.
it.each([
  ['broken', (key: string) => `{"DEEPL_API_KEY": ${key}}`],
  ['with a value that cannot be', (key: string) => `{"batchSize": "${key}", "localServerKind": "${key}"}`],
  ['no object', (key: string) => `["${key}"]`],
])('says of a config that is %s only where it is, on every route, and nowhere what is in it', async (_what, content) => {
  const secret = 'sk-secret-abcdef'
  mkdirSync(dirname(configFile()), { recursive: true })
  writeFileSync(configFile(), content(secret))
  await start()
  const { value: list } = await ask('GET', '/api/settings/folders')
  const answers = await Promise.all(
    ([
      ['GET', '', undefined], ['PUT', '', { debug: true }], ['PUT', '/keys/DEEPL_API_KEY', { value: 'x' }], ['DELETE', '/keys/DEEPL_API_KEY', undefined],
      ['GET', '/local-model', undefined], ['GET', '/usage', undefined], ['GET', '/folder', undefined], ['PUT', '/folder', { id: list.id }], ['DELETE', '/folder', undefined],
      ['GET', '/templates', undefined], ['POST', '/templates/approved', { locale: 'tr' }], ['PUT', '/templates/approved', { locale: 'tr', text: 'x' }],
      ['POST', '/templates/approved/reset', { locale: 'tr' }], ['DELETE', '/templates/approved?locale=tr', undefined], ['POST', '/reveal', { folder: 'files' }],
    ] as const).map(async ([method, path, body]) => [`${method} ${path}`, await ask(method, `/api/settings${path}`, body)] as const),
  )
  for (const [route, { status, value, text }] of answers) {
    expect([route, status, value.message]).toEqual([route, 409, `The file with your settings has a mistake in it: ${configFile()}`])
    expect(text).not.toContain('sk-')
  }
  // What needs no setting is there all the same.
  for (const path of ['/about', '/folders']) expect([path, (await ask('GET', `/api/settings${path}`)).status]).toEqual([path, 200])
  expect(errors.join()).not.toContain('sk-')
  expect(readFileSync(configFile(), 'utf8')).toBe(content(secret))
})

describe('GET /api/settings/local-model', () => {
  it('says whether it is there, in no words of the engine', async () => {
    const checkLocalModel = vi.fn(async (target: { baseUrl: string; model: string }) => ({ ...target, state: 'missing' as const, message: 'Run: ollama pull it' }))
    saveConfig({ ollama: { baseUrl: 'http://me:pw@127.0.0.1:1', model: 'qwen3:8b' } })
    await start({ checkLocalModel })
    const { value } = await ask('GET', '/api/settings/local-model')
    expect(value).toEqual({ state: 'missing', model: 'qwen3:8b', isOffered: { reviewer: false, engine: false } })
    expect(checkLocalModel).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ollama', model: 'qwen3:8b' }))
  })

  it('asks nobody when the config names none', async () => {
    const checkLocalModel = vi.fn()
    saveConfig({ localServerKind: 'openai-compatible' })
    await start({ checkLocalModel })
    expect((await ask('GET', '/api/settings/local-model')).value).toEqual({ state: 'none', isOffered: { reviewer: false, engine: false } })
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

  // To open one of these on macOS is to start it.
  it.each(['Thing.app', 'Thing.APP', 'a.bundle', 'a.prefPane', 'a.workflow', 'a.pkg'])('takes no program for a folder: %s', async (name) => {
    onMacOS()
    mkdirSync(join(home(), 'Work'))
    const showInFolder = vi.fn(async () => true)
    await start({ showInFolder })
    const id = await inside('Work')
    mkdirSync(join(home(), 'Work', name, 'Contents'), { recursive: true })
    expect((await list(id)).folders).toEqual([])
    // As the command can set it.
    for (const fetchDir of [join(home(), 'Work', name), join(home(), 'Work', name, 'Contents')]) {
      saveConfig({ fetchDir })
      expect((await ask('POST', '/api/settings/reveal', { folder: 'files' })).status).toBe(403)
    }
    expect(showInFolder).not.toHaveBeenCalled()
  })

  it('knows a program by every name on the way, but not by the home folder', async () => {
    onMacOS()
    mkdirSync(join(home(), 'Work.app', 'in it'), { recursive: true })
    expect(isInBundle(join(home(), 'Work.app', 'in it'))).toBe(true)
    expect(isInBundle(join(home(), 'My.apps', 'x.application'))).toBe(false)
    // The home folder has the name that its owner has.
    vi.stubEnv('POLYGLOTS_HOME', join(home(), 'jane.app'))
    mkdirSync(process.env.POLYGLOTS_HOME!)
    expect(isInBundle(join(process.env.POLYGLOTS_HOME!, 'Work'))).toBe(false)
  })

  // An id of a program is given out only where the program is the home folder
  // itself. What is known by one is looked at again all the same.
  it('chooses no program by an id either', async () => {
    onMacOS()
    const outer = home()
    mkdirSync(join(outer, 'jane.app', 'Work'), { recursive: true })
    vi.stubEnv('POLYGLOTS_HOME', join(outer, 'jane.app'))
    await start()
    const id = await inside('Work')
    vi.stubEnv('POLYGLOTS_HOME', outer)
    expect((await ask('PUT', '/api/settings/folder', { id })).status).toBe(404)
    expect((await ask('GET', `/api/settings/folders?in=${id}`)).status).toBe(404)
  })

  it.skipIf(process.platform === 'win32')('opens no program through a link', async () => {
    onMacOS()
    mkdirSync(join(home(), 'Thing.app'))
    symlinkSync(join(home(), 'Thing.app'), join(home(), 'harmless'))
    const showInFolder = vi.fn(async () => true)
    saveConfig({ fetchDir: join(home(), 'harmless') })
    await start({ showInFolder })
    expect((await ask('POST', '/api/settings/reveal', { folder: 'files' })).status).toBe(403)
    expect(showInFolder).not.toHaveBeenCalled()
  })

  it('lists no more than 500, and says so', async () => {
    for (let i = 0; i < 501; i++) mkdirSync(join(home(), 'Work', `f${i}`), { recursive: true })
    await start()
    const work = await list(await inside('Work'))
    expect([work.folders.length, work.isCut]).toEqual([500, true])
    expect(await list()).not.toHaveProperty('isCut')
  })

  it('leaves out what the system keeps in the home folder, and only there', async () => {
    for (const name of ['Library', 'AppData', 'snap']) mkdirSync(join(home(), 'Work', name), { recursive: true })
    for (const name of ['Library', 'AppData', 'snap']) mkdirSync(join(home(), name))
    await start()
    const names = (await list()).folders.map((f) => f.name)
    for (const name of ['Library', 'AppData', 'snap']) expect(names).not.toContain(name)
    expect((await list(await inside('Work'))).folders).toHaveLength(3)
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
    expect(value.message).not.toMatch(ENGINE_WORDS)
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
    // In bytes, which is what the file has.
    expect((await ask('PUT', at('approved'), { locale: 'tr', text: 'ş'.repeat(33_000) })).status).toBe(413)
    expect(readFileSync(templateFile('tr', 'approved'), 'utf8')).toBe(starterTemplate('tr', 'approved'))
  })
})

describe('About', () => {
  it('says the version and where things are', async () => {
    await start()
    expect((await ask('GET', '/api/settings/about')).value).toEqual({ version: '9.9.9', settingsFolder: configDir(), dataFolder: dataDir() })
  })

  it('opens a folder of three, and no path', async () => {
    const showInFolder = vi.fn(async () => true)
    await start({ showInFolder })
    mkdirSync(configDir(), { recursive: true })
    expect((await ask('POST', '/api/settings/reveal', { folder: 'settings' })).value).toEqual({ opened: true })
    expect((await ask('POST', '/api/settings/reveal', { folder: 'files' })).value).toEqual({ opened: true })
    expect(showInFolder.mock.calls).toEqual([[configDir(), undefined], [visibleDir(), undefined]])
    for (const folder of ['/etc', 'constructor', undefined, 5]) expect((await ask('POST', '/api/settings/reveal', { folder })).status).toBe(400)
    expect(showInFolder).toHaveBeenCalledTimes(2)
  })

  it('shows nothing where a file stands in the place of the folder, or nothing', async () => {
    const showInFolder = vi.fn(async () => true)
    await start({ showInFolder })
    rmSync(dataDir(), { recursive: true, force: true })
    expect((await ask('POST', '/api/settings/reveal', { folder: 'data' })).status).toBe(404)
    writeFileSync(dataDir(), '#!/bin/sh')
    expect((await ask('POST', '/api/settings/reveal', { folder: 'data' })).status).toBe(403)
    expect(showInFolder).not.toHaveBeenCalled()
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
    expect(value.message).not.toMatch(ENGINE_WORDS)
  }
})

describe('the models of the reviewers', () => {
  const HYDROGEN = { id: 'gemini-4-hydrogen-low', name: 'Gemini Hydrogen (Low)' }
  const NEON = { id: 'gemini-4-neon-high', name: 'Gemini Neon (High)' }
  /** The agents' lists, as src/agent/models.ts gives them. */
  const has = (list: AgentModelList) => ({ agentModels: { list: vi.fn(async () => list), forget: vi.fn() } })
  const list = (reviewer: string) => ask('GET', `/api/settings/models/${reviewer}`)

  it('are what the agent has, with the one that is recommended', async () => {
    await start(has({ models: [NEON, HYDROGEN] }))
    // By the name under which their verdicts are kept, and which every other
    // screen shows. The list of agy leaves the version out.
    expect((await list('antigravity')).value).toEqual({
      models: [{ id: NEON.id, name: 'Gemini 4 Neon (High)' }, { id: HYDROGEN.id, name: 'Gemini 4 Hydrogen (Low)' }],
      recommended: HYDROGEN.id,
      preselect: HYDROGEN.id,
    })
  })

  it('come with what the agent itself is set to', async () => {
    const file = antigravitySettingsFile(homedir())
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ model: 'Gemini 4 Neon (High)', trustedWorkspaces: ['/secret'] }))
    await start(has({ models: [NEON, HYDROGEN] }))
    const { value, text } = await list('antigravity')
    expect(value.own).toBe('Gemini 4 Neon (High)')
    expect(text).not.toContain('secret')
  })

  it('come with the one that is chosen, whether or not it is among them', async () => {
    saveConfig({ antigravity: { model: 'gemini-4-gone-low' }, claude: { model: 'opus' } })
    await start(has({ models: [NEON] }))
    expect((await list('antigravity')).value.chosen).toEqual({ id: 'gemini-4-gone-low', name: 'Gemini 4 Gone (Low)' })
    expect((await list('claude')).value.chosen).toEqual({ id: 'opus', name: 'opus' })
  })

  it('say why there are none', async () => {
    await start(has({ models: [], missing: 'signed-out' }))
    expect((await list('antigravity')).value).toEqual({ models: [], missing: 'signed-out' })
  })

  it.each(['local', 'none', 'nobody', '..%2Fx'])('are not there for %s', async (reviewer) => {
    await start(has({ models: [HYDROGEN] }))
    expect((await list(reviewer)).status).toBe(404)
  })

  it.each([['claudeModel', 'claude'], ['antigravityModel', 'antigravity'], ['codexModel', 'codex']] as const)('are chosen by an id of the list: %s', async (name, provider) => {
    saveConfig({ codex: { effort: 'low' } })
    await start(has({ models: [HYDROGEN] }))
    const { status, value } = await put({ [name]: HYDROGEN.id })
    expect([status, value[name]]).toEqual([200, HYDROGEN.id])
    expect(loadConfig()[provider]?.model).toBe(HYDROGEN.id)
    expect(told).toEqual(['settings'])
    expect((await put({ [name]: '' })).value[name]).toBe('')
    expect(loadConfig()[provider]).not.toHaveProperty('model')
    expect(loadConfig().codex?.effort).toBe('low')
  })

  // What is saved goes on a command line. Neither a name, nor anything that
  // only looks like an id, comes from the page.
  it.each(['gemini-4-other-low', 'Gemini Hydrogen (Low)', '--evil', 'x; rm', 5, null, { id: HYDROGEN.id }])('refuse %j', async (value) => {
    await start(has({ models: [HYDROGEN] }))
    const { status } = await put({ antigravityModel: value })
    expect(status).toBe(400)
    expect(loadConfig().antigravity).toBeUndefined()
  })

  it('refuse a saved one that is no id at all, and say so', async () => {
    mkdirSync(dirname(configFile()), { recursive: true })
    writeFileSync(configFile(), JSON.stringify({ codex: { model: '--help' } }))
    await start(has({ models: [HYDROGEN] }))
    const { status, value } = await put({ codexModel: '--help' })
    expect([status, value.message]).toEqual([400, 'The saved model cannot be used. Choose another one from the list.'])
    expect(errors).toEqual([])
    expect((await put({ codexModel: '' })).status).toBe(200)
  })

  it('keep the saved one when the list is missing or has it no more', async () => {
    saveConfig({ antigravity: { model: 'gemini-gone-low' } })
    await start(has({ models: [], missing: 'signed-out' }))
    expect((await put({ antigravityModel: 'gemini-gone-low' })).status).toBe(200)
    expect((await put({ antigravityModel: HYDROGEN.id })).status).toBe(400)
    expect(loadConfig().antigravity).toEqual({ model: 'gemini-gone-low' })
  })
})
