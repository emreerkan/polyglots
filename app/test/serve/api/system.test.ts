import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveConfig } from '../../../src/config.js'
import { configFile, visibleDir } from '../../../src/paths.js'
import { routes } from '../../../src/serve/api/index.js'
import type { Services } from '../../../src/serve/services.js'
import { sessionRoutes } from '../../../src/serve/session.js'
import { RELEASES_URL } from '../../../src/docs-links.js'
import { askManifest } from '../../../src/serve/api/setup-published.js'
import { DEFAULT_TUI_STATE } from '../../../src/tui/state.js'
import { WHATS_NEW } from '../../../src/tui/whats-new.js'
import { agentStatus, manifestWith, memoryTuiState, tmEntry } from '../../tui/helpers.js'
import { send } from '../helpers.js'
import { fakeServices, startApi, type Api } from '../services.js'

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
