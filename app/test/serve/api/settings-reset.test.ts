import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG, loadConfig, loadSecrets, saveConfig, saveSecret } from '../../../src/config.js'
import { configDir, configFile } from '../../../src/paths.js'
import type { Services } from '../../../src/serve/services.js'
import { localeConfigured } from '../../../src/tui/setup.js'
import { DEFAULT_TUI_STATE, loadTuiState, saveTuiState } from '../../../src/tui/state.js'
import { own, send } from '../helpers.js'
import { fakeServices, startApi, type Api, type FakeJobs } from '../services.js'

// The services are real where they touch the settings, in the temporary home of
// the test.

const BROKEN = '{"defaultLocale": "tr", "batchSize": sk-secret-abcdef}'
let api: Api
let told: string[]
const errors: string[] = []

async function start(patch: Partial<Services> = {}): Promise<Services> {
  const services = fakeServices({ loadConfig, saveConfig, loadSecrets, loadTuiState, saveTuiState, localeConfigured, liveRunCount: () => 0, ...patch })
  told = []
  errors.length = 0
  services.changes.subscribe((what) => told.push(what))
  api = await startApi(services, (err) => errors.push(err.stack ?? err.message))
  return services
}
function breakIt(text = BROKEN): void {
  mkdirSync(configDir(), { recursive: true })
  writeFileSync(configFile(), text)
}
const reset = () => api.post('/api/settings/reset', {})
const copies = () => readdirSync(configDir()).filter((name) => name.startsWith('config-broken')).sort()
const mode = (path: string) => (statSync(path).mode & 0o777).toString(8)
const today = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

afterEach(async () => {
  vi.restoreAllMocks()
  if (existsSync(configDir())) chmodSync(configDir(), 0o700)
  await api?.server.close()
})

describe('POST /api/settings/reset', () => {
  it.each([['no JSON', BROKEN], ['a value that cannot be', '{"batchSize": "sk-secret-abcdef"}'], ['no object', '["sk-secret-abcdef"]']])('keeps a file with %s under another name, and begins with the defaults', async (_what, text) => {
    breakIt(text)
    chmodSync(configFile(), 0o644)
    await start()
    const copy = join(configDir(), `config-broken-${today()}.json`)
    const { status, value, res } = await reset()
    expect([status, value]).toEqual([200, { state: 'reset', copy }])
    expect(res.body).not.toMatch(/secret/)
    expect(readFileSync(copy, 'utf8')).toBe(text)
    expect(loadConfig()).toEqual(DEFAULT_CONFIG)
    expect(existsSync(configFile())).toBe(true)
    // It can have a key in it that somebody has put there by hand.
    if (process.platform !== 'win32') expect([mode(copy), mode(configFile())]).toEqual(['600', '600'])
    expect(told).toEqual(expect.arrayContaining(['settings', 'setup']))
    expect((await api.get('/api/system/info')).value.problem).toBeUndefined()
    expect(errors).toEqual([])
  })

  it('leaves everything else in the folder as it was, the keys above all', async () => {
    saveSecret('DEEPL_API_KEY', 'deepl-key-123456789')
    breakIt()
    for (const dir of ['templates', 'rules']) {
      mkdirSync(join(configDir(), dir))
      writeFileSync(join(configDir(), dir, 'tr.md'), 'mine')
    }
    await start()
    await reset()
    expect(loadSecrets().DEEPL_API_KEY).toBe('deepl-key-123456789')
    for (const dir of ['templates', 'rules']) expect(readFileSync(join(configDir(), dir, 'tr.md'), 'utf8')).toBe('mine')
  })

  it('never writes over a copy of before', async () => {
    await start()
    for (const n of [1, 2, 3]) {
      breakIt(`{broken ${n}`)
      expect((await reset()).value.state).toBe('reset')
    }
    expect(copies()).toEqual([`config-broken-${today()}-2.json`, `config-broken-${today()}-3.json`, `config-broken-${today()}.json`])
    expect(copies().map((name) => readFileSync(join(configDir(), name), 'utf8'))).toEqual(['{broken 2', '{broken 3', '{broken 1'])
  })

  // The terminal app remembers that the locale was chosen, and the setup would
  // pass over the step with it.
  it('has the setup begin as for a new person, and keeps what belongs to a locale', async () => {
    saveTuiState({ ...DEFAULT_TUI_STATE, wizard: { dismissed: true, skipped: ['keys'], confirmed: ['locale', 'provider'], locales: { tr: { asked: true, skipped: ['memory'], confirmed: ['glossary'] } } }, recentLocales: ['tr'] })
    breakIt()
    await start()
    await reset()
    const { setup } = (await api.get('/api/setup')).value
    expect(setup.steps).toMatchObject({ locale: 'missing', keys: 'missing' })
    expect(setup.finished).toBeUndefined()
    const { wizard, recentLocales } = loadTuiState()
    expect(wizard.locales.tr).toMatchObject({ skipped: ['memory'], confirmed: ['glossary'] })
    expect(recentLocales).toEqual(['tr'])
  })

  it('changes nothing when the file can be read, as at a second press, and says so', async () => {
    breakIt()
    await start()
    expect((await reset()).value.state).toBe('reset')
    saveConfig({ defaultLocale: 'de', batchSize: 7 })
    const before = readFileSync(configFile(), 'utf8')
    expect((await reset()).value).toEqual({ state: 'readable' })
    expect(readFileSync(configFile(), 'utf8')).toBe(before)
    expect(copies()).toHaveLength(1)
  })

  it('makes one copy of two presses at once', async () => {
    breakIt()
    await start()
    expect((await Promise.all([reset(), reset()])).map(({ value }) => value.state).sort()).toEqual(['readable', 'reset'])
    expect(copies()).toHaveLength(1)
  })

  it('takes nothing from the page', async () => {
    breakIt()
    await start()
    const { value } = await api.post('/api/settings/reset', { copy: '../../stolen.json', file: '/etc/hosts', state: 'x' })
    expect(value.copy).toBe(join(configDir(), `config-broken-${today()}.json`))
  })

  it('needs the session', async () => {
    breakIt()
    await start()
    const { status } = await send(api.port, '/api/settings/reset', { method: 'POST', headers: own(api.port), body: '{}' })
    expect(status).toBe(401)
    expect(readFileSync(configFile(), 'utf8')).toBe(BROKEN)
  })

  it.each([['of this server', 0], ['of a terminal', 1], ['that nobody can tell of', 'unknown' as const]])('waits for a run %s, which reads the settings with each batch', async (what, live) => {
    breakIt()
    const services = await start({ liveRunCount: () => live })
    if (what === 'of this server') (services.jobs as FakeJobs).put({ id: 'a', state: 'paused' })
    const { status, value } = await reset()
    expect(status).toBe(409)
    expect(value.message).toContain('A run is going')
    expect(readFileSync(configFile(), 'utf8')).toBe(BROKEN)
    expect(copies()).toEqual([])
  })

  // Nor is a file reset that the disk only failed to give once.
  it('leaves a file alone that is only out of reach for now', async () => {
    saveConfig({ defaultLocale: 'tr' })
    await start({ loadConfig: () => { throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' }) } })
    const { status, value } = await reset()
    expect(status).toBe(409)
    expect(value.message).toContain('Try again')
    expect(copies()).toEqual([])
    expect(loadConfig().defaultLocale).toBe('tr')
  })

  it('puts the file back when the new one cannot be written', async () => {
    breakIt()
    await start({ saveConfig: () => { throw Object.assign(new Error('ENOSPC: sk-secret-abcdef'), { code: 'ENOSPC' }) } })
    const { status, value } = await reset()
    expect(status).toBe(500)
    expect(value.message).toContain('Nothing was changed')
    expect(value.message).not.toContain('secret')
    expect(readFileSync(configFile(), 'utf8')).toBe(BROKEN)
    expect(copies()).toEqual([])
    expect(told).toEqual([])
  })

  it('takes the item away that starts polyglots at sign-in, as the switch for it is off, and does not fail with it', async () => {
    breakIt()
    const setStartAtSignIn = vi.fn(async () => { throw new Error('no') })
    await start({ setStartAtSignIn })
    expect((await reset()).value.state).toBe('reset')
    expect(setStartAtSignIn).toHaveBeenCalledWith(false)
  })

  describe.skipIf(process.platform === 'win32')('where files have links and rights', () => {
    it('renames a symbolic link and leaves the file that it leads to as it is', async () => {
      const real = join(dirname(configDir()), 'dotfiles.json')
      mkdirSync(configDir(), { recursive: true })
      writeFileSync(real, BROKEN, { mode: 0o644 })
      symlinkSync(real, configFile())
      await start()
      const { value } = await reset()
      expect(value).toEqual({ state: 'reset', copy: expect.any(String), wasLink: true })
      expect(readlinkSync(value.copy)).toBe(real)
      expect([readFileSync(real, 'utf8'), mode(real)]).toEqual([BROKEN, '644'])
      expect(lstatSync(configFile()).isSymbolicLink()).toBe(false)
      expect(loadConfig()).toEqual(DEFAULT_CONFIG)
    })

    it.skipIf(process.getuid?.() === 0)('says so when the folder cannot be written to', async () => {
      breakIt()
      await start()
      chmodSync(configDir(), 0o500)
      const { status, value } = await reset()
      expect(status).toBe(409)
      expect(value.message).toBe(`polyglots could not rename the file with your settings. Nothing was changed. See whether it may write to this folder: ${configDir()}`)
      expect(readFileSync(configFile(), 'utf8')).toBe(BROKEN)
      expect(copies()).toEqual([])
      expect(errors).toEqual([])
    })

    it.skipIf(process.getuid?.() === 0)('works for a file that may not be read', async () => {
      breakIt()
      chmodSync(configFile(), 0)
      await start()
      const { value } = await reset()
      expect(value.state).toBe('reset')
      expect(readFileSync(value.copy, 'utf8')).toBe(BROKEN)
    })

    it.skipIf(process.getuid?.() === 0)('names the old file when neither the new one can be written nor the old one put back', async () => {
      breakIt()
      await start({ saveConfig: () => {
        chmodSync(configDir(), 0o500)
        throw Object.assign(new Error('ENOSPC: sk-secret-abcdef'), { code: 'ENOSPC' })
      } })
      const { status, value } = await reset()
      const copy = join(configDir(), `config-broken-${today()}.json`)
      expect([status, value.message]).toEqual([500, `The new settings could not be written. The old file is now called ${copy}`])
      expect(readFileSync(copy, 'utf8')).toBe(BROKEN)
      // It is gone from its place, so every window has to look again.
      expect(told).toContain('settings')
      expect(errors).toEqual([])
    })

    it('says so when a folder has the name of the file', async () => {
      mkdirSync(configFile(), { recursive: true })
      await start()
      expect((await reset()).status).toBe(409)
      expect(copies()).toEqual([])
      rmSync(configFile(), { recursive: true })
    })
  })
})

it('says of the settings file, and of nothing else, that it can be reset', async () => {
  breakIt()
  const services = await start()
  for (const path of ['/api/system/info', '/api/setup']) expect([path, (await api.get(path)).value.hasBrokenSettings]).toEqual([path, true])
  rmSync(configFile())
  vi.spyOn(services, 'loadSecrets').mockImplementation(() => { throw new Error('no') })
  for (const path of ['/api/system/info', '/api/setup']) {
    const { value } = await api.get(path)
    expect([path, value.problem, value.hasBrokenSettings]).toEqual([path, 'The file with your API keys cannot be read.', undefined])
  }
})
