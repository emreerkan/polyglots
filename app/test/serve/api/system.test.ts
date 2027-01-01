import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveConfig } from '../../../src/config.js'
import { configFile, visibleDir } from '../../../src/paths.js'
import { routes } from '../../../src/serve/api/index.js'
import type { ApiError } from '../../../src/serve/router.js'
import { newerVersion, type Services } from '../../../src/serve/services.js'
import { createSessions, loadSecret, localCall, sessionRoutes } from '../../../src/serve/session.js'
import { RELEASES_URL } from '../../../src/docs-links.js'
import { askManifest } from '../../../src/serve/api/setup-published.js'
import { DEFAULT_TUI_STATE } from '../../../src/tui/state.js'
import { WHATS_NEW } from '../../../src/tui/whats-new.js'
import type { Build } from '../../../src/version.js'
import { agentStatus, manifestWith, memoryTuiState, tmEntry } from '../../tui/helpers.js'
import { send } from '../helpers.js'
import { fakeServices, startApi, type Api, type FakeJobs } from '../services.js'

let api: Api | undefined
afterEach(async () => {
  await api?.server.close()
  api = undefined
})
async function info(services: Services) {
  await api?.server.close()
  api = await startApi(services)
  return (await api.get('/api/system/info')).value
}

describe('GET /api/system/info', () => {
  it('says what is set up', async () => {
    saveConfig({ defaultLocale: 'tr_TR', reviewProvider: 'claude', defaultDraftEngine: 'none' })
    const services = fakeServices({ localeConfigured: () => true, glossaryCount: () => 5, memoryCount: () => 9, hasLocaleRules: () => true })
    expect(await info(services)).toEqual({
      version: '9.9.9',
      workingFolder: visibleDir(),
      locale: 'tr',
      reviewer: 'claude',
      setup: { steps: { locale: 'done', provider: 'done', keys: 'done', glossary: 'done', memory: 'done', rules: 'done' }, done: 6, total: 6, finished: true },
    })
  })

  it('has the model that a review would use', async () => {
    saveConfig({ reviewProvider: 'antigravity', antigravity: { model: 'gemini-4-hydrogen-low' } })
    expect((await info(fakeServices())).model).toBe('Gemini 4 Hydrogen (Low)')
    saveConfig({ reviewProvider: 'claude' })
    expect(await info(fakeServices())).not.toHaveProperty('model')
    saveConfig({ reviewProvider: 'none' })
    expect(await info(fakeServices())).not.toHaveProperty('model')
  })

  // agy's own default took four minutes for 25 strings. Not for a person who
  // has made a choice, that of the default included.
  it('says that Antigravity goes by its slow default, where nobody has chosen', async () => {
    saveConfig({ reviewProvider: 'antigravity' })
    expect((await info(fakeServices())).isSlow).toBe(true)
    saveConfig({ antigravity: {} })
    expect(await info(fakeServices())).not.toHaveProperty('isSlow')
    saveConfig({ antigravity: { model: 'gemini-4-neon-high' } })
    expect(await info(fakeServices())).not.toHaveProperty('isSlow')
    saveConfig({ reviewProvider: 'claude' })
    expect(await info(fakeServices())).not.toHaveProperty('isSlow')
  })

  it('answers for a fresh install, with no locale', async () => {
    const value = await info(fakeServices())
    expect(value).not.toHaveProperty('locale')
    expect(value.setup).toMatchObject({ steps: { locale: 'missing', glossary: 'missing', rules: 'missing' }, total: 6 })
  })

  it('leaves the memory unknown, as only the network can say whether there is one to fetch', async () => {
    saveConfig({ defaultLocale: 'tr' })
    expect((await info(fakeServices())).setup.steps.memory).toBe('unknown')
  })

  it('knows of the memory once somebody has asked what is published', async () => {
    saveConfig({ defaultLocale: 'tr' })
    const services = fakeServices({ dataClient: { ...fakeServices().dataClient, manifest: async () => manifestWith({ tm: [tmEntry()] }) } })
    await askManifest(services)
    expect((await info(services)).setup.steps.memory).toBe('missing')
    // It has none for this one, so there is nothing left to do.
    saveConfig({ defaultLocale: 'de' })
    expect((await info(services)).setup.steps.memory).toBe('done')
  })

  it('says whether the person has gone through the setup, wherever they did', async () => {
    const services = fakeServices(memoryTuiState(DEFAULT_TUI_STATE))
    expect((await info(services)).setup).not.toHaveProperty('finished')
    services.saveTuiState({ ...DEFAULT_TUI_STATE, wizard: { ...DEFAULT_TUI_STATE.wizard, dismissed: true } })
    expect((await info(services)).setup.finished).toBe(true)
  })

  it('does not wait long for the agents, and tells the pages when they are known', async () => {
    let found!: (agents: Awaited<ReturnType<Services['discoverAgents']>>) => void
    const looked = new Promise<Awaited<ReturnType<Services['discoverAgents']>>>((resolve) => (found = resolve))
    const services = fakeServices({ discoverAgents: () => looked })
    const told: string[] = []
    services.changes.subscribe((what) => told.push(what))
    expect((await info(services)).setup.steps.provider).toBe('unknown')
    expect(told).toEqual([])
    found([agentStatus('claude')])
    await vi.waitFor(() => expect(told).toEqual(['setup']))
    expect((await api!.get('/api/system/info')).value.setup.steps.provider).toBe('done')
    expect(told).toEqual(['setup'])
  })

  it('takes a search for agents that failed as unknown', async () => {
    const services = fakeServices({ discoverAgents: () => Promise.reject(new Error('no')) })
    expect((await info(services)).setup.steps.provider).toBe('unknown')
  })

  it('starts no agent to ask about it when none is used', async () => {
    saveConfig({ reviewProvider: 'none' })
    const discoverAgents = vi.fn(async () => [])
    expect((await info(fakeServices({ discoverAgents }))).setup.steps.provider).toBe('done')
    expect(discoverAgents).not.toHaveBeenCalled()
  })

  it('still answers when the config or the folder is broken, and says what is wrong', async () => {
    mkdirSync(dirname(configFile()), { recursive: true })
    writeFileSync(configFile(), '{')
    const broken = await info(fakeServices())
    expect(broken).toMatchObject({ version: '9.9.9', problem: expect.stringContaining(configFile()) })
    expect(broken).not.toHaveProperty('workingFolder')

    writeFileSync(configFile(), '{}')
    writeFileSync(visibleDir(), 'a file')
    expect(await info(fakeServices())).toMatchObject({ problem: expect.stringContaining(visibleDir()) })
  })

  // The person has to find the file or the folder that is named, and nothing
  // else of it is for them.
  it('masks a key in what is wrong, and cuts every path but the one to look at', async () => {
    const dir = '/srv/of jane/my files'
    const workingFolder = () => {
      throw new Error(`The folder for your files, ${dir}, cannot be used: EACCES, mkdir '${dir}' for '/srv/other/x' with sk-proj-Ab12Cd34Ef56Gh78Ij90`)
    }
    expect((await info(fakeServices({ workingFolder }))).problem).toBe(`The folder for your files, ${dir}, cannot be used: EACCES, mkdir '${dir}' for 'x' with [redacted]`)
  })
})

describe('GET /api/system/whats-new', () => {
  const news = async (seen: string | undefined, patch: Partial<Services> = {}) => {
    await api?.server.close()
    api = await startApi(fakeServices({ version: '1.14.0', ...patch }))
    const { status, value } = await api.get(`/api/system/whats-new${seen === undefined ? '' : `?seen=${encodeURIComponent(seen)}`}`)
    expect(status).toBe(200)
    return { versions: value.news.map((one: { version: string }) => one.version), ...value }
  }
  const terminalSaw = (seen: string | undefined): Partial<Services> => ({
    loadTuiState: () => ({ ...DEFAULT_TUI_STATE, whatsNew: seen === undefined ? {} : { seen } }),
  })

  it("has the terminal app's lines for every version since the one that was seen", async () => {
    const answer = await news('1.11.0')
    expect(answer.versions).toEqual(['1.14.0', '1.13.0', '1.12.0'])
    expect(answer.news[1]).toEqual({ version: '1.13.0', items: WHATS_NEW['1.13.0'] })
    expect(answer).toMatchObject({ seen: '1.14.0', releases: `https://${RELEASES_URL}` })
    expect((await news('1.14.0')).versions).toEqual([])
  })

  it('does not tell again after a way back to an older version', async () => {
    expect(await news('1.15.0')).toMatchObject({ versions: [], seen: '1.15.0' })
  })

  // The first visit of a browser: whoever used the terminal app has read there
  // what it showed, and to a new person nothing is new.
  it('goes by what the terminal app has shown when the browser remembers nothing, or nonsense', async () => {
    for (const seen of [undefined, '', '../../etc', '1.2']) {
      expect((await news(seen, terminalSaw('1.12.0'))).versions).toEqual(['1.14.0', '1.13.0'])
      expect((await news(seen, terminalSaw('1.14.0'))).versions).toEqual([])
      expect((await news(seen, terminalSaw(undefined))).versions).toEqual(['1.14.0'])
    }
  })
})

it('says in fixed words that the keys cannot be read, with no path (N-35)', async () => {
  const loadSecrets = () => {
    throw new Error("EACCES: permission denied, open '/Users/me/.config/polyglots/.env'")
  }
  const value = await info(fakeServices({ loadSecrets }))
  expect(value.problem).toBe('The file with your API keys cannot be read.')
  expect(JSON.stringify(value)).not.toContain('/Users/me')
})

it('asks for the session on every route that is not marked otherwise', async () => {
  api = await startApi(fakeServices())
  const guarded = routes.filter((route) => !route.open && !route.local)
  expect(guarded.length).toBeGreaterThan(10)
  for (const route of guarded) {
    const headers = { origin: `http://127.0.0.1:${api.port}`, 'content-type': 'application/json' }
    const res = await send(api.port, route.path.replaceAll(/:\w+/g, 'x'), { method: route.method, headers })
    expect([route.method, route.path, res.status]).toEqual([route.method, route.path, 401])
  }
})

// Whoever adds one here lets everybody on this computer in, or every command:
// a decision, and not a line that a merge brings along.
it('has these routes without the session, and no other', () => {
  const all = [...routes, ...sessionRoutes(fakeServices().sessions, { port: () => 0, onSignIn: () => {}, onError: () => {} })]
  const marked = (as: 'open' | 'local') => all.filter((route) => route[as]).map(({ method, path }) => `${method} ${path}`).sort()
  expect(marked('open')).toEqual(['GET /api/session/challenge', 'POST /api/session', 'POST /api/session/claim', 'POST /api/session/request'])
  expect(marked('local')).toEqual(['POST /api/session/code', 'POST /api/system/stop'])
})

describe('another version', () => {
  const secret = loadSecret
  async function started(patch: Partial<Services> = {}) {
    const services = fakeServices({ sessions: createSessions(secret()), version: '1.16.0', ...patch })
    api = await startApi(services)
    const told: string[] = []
    services.changes.subscribe((what) => told.push(what))
    const wants = (body: object) => localCall(api!.port, secret(), 'POST', '/api/system/stop', { pid: process.pid, ...body }).then(() => 'stops', (err: ApiError) => err.status)
    const version = async () => (await api!.get('/api/system/version')).value
    return { services, told, wants, version }
  }

  it('that found work going on is known to the pages until it can take over', async () => {
    const { services, told, wants, version } = await started()
    expect(await version()).toEqual({ version: '1.16.0' })
    let end!: () => void
    const work = services.busy.while(() => new Promise<void>((resolve) => (end = resolve)))
    expect(await wants({ version: '1.17.0' })).toBe(409)
    expect(told).toEqual(['setup'])
    expect(await version()).toEqual({ version: '1.16.0', installed: { version: '1.17.0', waitsFor: 'work' } })
    end()
    await work
    expect(await version()).toEqual({ version: '1.16.0', installed: { version: '1.17.0' } })
  })

  it('is told to wait for the runs, when it is those', async () => {
    const { services, wants, version } = await started()
    ;(services.jobs as FakeJobs).put({ id: 'a' })
    await api!.server.close()
    api = await startApi(services, undefined, undefined, () => services.jobs.running())
    expect(await wants({ version: '1.17.0' })).toBe(409)
    expect((await version()).installed).toEqual({ version: '1.17.0', waitsFor: 'runs' })
  })

  it('can be a later build of this version, and an earlier one is none', async () => {
    const { services, wants, version } = await started({ build: { built: 2 } })
    void services.busy.while(() => new Promise(() => {}))
    for (const built of [1, 2, '3', null]) expect(await wants({ version: '1.16.0', built })).toBe(409)
    expect(await version()).not.toHaveProperty('installed')
    expect(await wants({ version: '1.16.0', commits: 3, built: 3 })).toBe(409)
    expect((await version()).installed).toEqual({ version: '1.16.0+3', waitsFor: 'work' })
  })

  it('is none when it only asked to stop, is this one or an older one, or sends something else', async () => {
    const { services, told, wants, version } = await started()
    void services.busy.while(() => new Promise(() => {}))
    for (const body of [{}, { version: '1.16.0' }, { version: '<b>1.17.0</b>' }, { version: 7 }, { version: '1.15.0' }, { version: '1.17.0-rc.1' }, { pid: 1, version: '1.17.0' }]) expect(await wants(body)).toBe(409)
    expect(told).toEqual([])
    expect(await version()).toEqual({ version: '1.16.0' })
  })
})

// What npm has put there under a server that goes on with what it has loaded.
describe('a newer version in the files of this one', () => {
  async function started(patch: Partial<Services> = {}) {
    const ends: Array<(how: { code: number; said: string }) => void> = []
    const services = fakeServices({ version: '1.16.0', installedVersion: () => ({ version: '1.17.0' }), startInstalled: () => new Promise((resolve) => ends.push(resolve)), ...patch })
    api = await startApi(services, undefined, undefined, () => services.jobs.running())
    const told: string[] = []
    services.changes.subscribe((what) => told.push(what))
    return { services, ends, told, version: async () => (await api!.get('/api/system/version')).value, restart: () => api!.post('/api/system/restart', {}) }
  }

  it('is known to the pages, which can have it started', async () => {
    const { version } = await started({ newerVersion: async () => '1.17.0' })
    expect(await version()).toEqual({ version: '1.16.0', installed: { version: '1.17.0', canRestart: true } })
    expect((await api!.get('/api/system/update')).value).not.toHaveProperty('latest')
  })

  it('does not hide one that is newer still', async () => {
    await started({ newerVersion: async () => '1.18.0' })
    expect((await api!.get('/api/system/update')).value.latest).toBe('1.18.0')
  })

  // Two builds of a checkout between two releases.
  it('can be a later build of the same version', async () => {
    const { version } = await started({ version: '1.17.0', build: { commits: 7, built: 1 }, installedVersion: () => ({ version: '1.17.0', commits: 7, built: 2 }), newerVersion: async () => undefined })
    expect(await version()).toEqual({ version: '1.17.0+7', built: 1, installed: { version: '1.17.0+7', canRestart: true } })
  })

  it('is started once, and takes the port by itself', async () => {
    const { ends, restart, version } = await started()
    expect((await restart()).status).toBe(200)
    expect((await restart()).status).toBe(200)
    expect(ends).toHaveLength(1)
    expect((await version()).installed).toEqual({ version: '1.17.0', canRestart: true, isStarting: true })
    expect((await api!.get('/api/system/info')).status).toBe(200)
  })

  it('is said not to have started, without its words, and can be tried again', async () => {
    const onError = vi.fn()
    const { ends, restart, version, told } = await started({ onError })
    await restart()
    ends[0]!({ code: 1, said: "Cannot find module '/Users/jane/x.js'" })
    await vi.waitFor(() => expect(told).toEqual(['setup', 'setup']))
    expect((await version()).installed).toEqual({ version: '1.17.0', canRestart: true, hasFailed: true })
    expect(onError.mock.calls[0]![0].message).toContain('Cannot find module')
    await restart()
    expect(ends).toHaveLength(2)
    expect((await version()).installed).not.toHaveProperty('hasFailed')
  })

  it('has failed too when it throws at once or says nothing for a minute, and the next version has not', async () => {
    let installed: Build = { version: '1.17.0' }
    const thrown = await started({ installedVersion: () => installed, startInstalled: () => { throw new Error('the disk is full') } })
    expect((await thrown.restart()).status).toBe(200)
    await vi.waitFor(async () => expect((await thrown.version()).installed).toHaveProperty('hasFailed'))
    installed = { version: '1.17.1' }
    expect((await thrown.version()).installed).toEqual({ version: '1.17.1', canRestart: true })
    await api!.server.close()
    const silent = await started()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await silent.restart()
      vi.advanceTimersByTime(60_000)
    } finally {
      vi.useRealTimers()
    }
    expect((await silent.version()).installed).toHaveProperty('hasFailed')
  })

  // It ends well when work began meanwhile and it was refused the port.
  it('has not failed when it left the port to this one', async () => {
    const { ends, restart, version, told } = await started()
    await restart()
    ends[0]!({ code: 0, said: '' })
    await vi.waitFor(() => expect(told).toEqual(['setup', 'setup']))
    expect((await version()).installed).toEqual({ version: '1.17.0', canRestart: true })
  })

  it('is not started while a run or other work goes on, nor when there is none', async () => {
    const { services, ends, restart, version } = await started()
    let end!: () => void
    const work = services.busy.while(() => new Promise<void>((resolve) => (end = resolve)))
    expect((await restart()).status).toBe(409)
    expect((await version()).installed).toMatchObject({ waitsFor: 'work' })
    end()
    await work
    ;(services.jobs as FakeJobs).put({ id: 'a' })
    expect((await restart()).status).toBe(409)
    expect((await version()).installed).toMatchObject({ waitsFor: 'runs' })
    expect(ends).toHaveLength(0)
    await api!.server.close()
    const none = await started({ installedVersion: () => undefined })
    expect((await none.restart()).status).toBe(409)
    expect(none.ends).toHaveLength(0)
  })
})

describe('GET /api/system/update', () => {
  it('has the newest version when it is a newer one, and the page that says how to get it', async () => {
    api = await startApi(fakeServices({ version: '1.16.0', newerVersion: async () => '1.17.0' }))
    expect((await api.get('/api/system/update')).value).toEqual({ latest: '1.17.0', page: 'https://ada.tools/polyglots/docs/install/#update' })
    expect(readFileSync(join(import.meta.dirname, '../../../../docs/install.md'), 'utf8')).toMatch(/^## Update$/m)
  })

  it('has none when there is none', async () => {
    api = await startApi(fakeServices())
    expect((await api.get('/api/system/update')).value).not.toHaveProperty('latest')
  })

  it('does not name one that is installed and only waits', async () => {
    const services = fakeServices({ sessions: createSessions(loadSecret()), version: '1.16.0', newerVersion: async () => '1.17.0' })
    api = await startApi(services)
    void services.busy.while(() => new Promise(() => {}))
    await localCall(api.port, loadSecret(), 'POST', '/api/system/stop', { pid: process.pid, version: '1.17.0' }).catch(() => {})
    expect((await api.get('/api/system/update')).value).not.toHaveProperty('latest')
  })
})

// Off by the setting, or by the variable that other tools go by too.
it('asks nobody for a newer version when that is switched off', async () => {
  const asked: string[] = []
  const ask = async () => (asked.push('npm'), '1.17.0')
  expect(await newerVersion(() => ({ updateCheck: false }), {}, ask)).toBeUndefined()
  expect(await newerVersion(() => ({}), { NO_UPDATE_NOTIFIER: '1' }, ask)).toBeUndefined()
  expect(await newerVersion(() => { throw new Error('broken') }, {}, ask)).toBeUndefined()
  expect(asked).toEqual([])
  expect(await newerVersion(() => ({}), {}, ask)).toBe('1.17.0')
})
