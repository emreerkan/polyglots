import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { loadConfig, saveConfig } from '../../../src/config.js'
import type { LocalesAnswer, PartsAnswer, SetupAnswer, SystemInfo } from '../../../src/serve/api-types.js'
import { finishParts } from '../../../src/serve/api/setup-parts.js'
import { stopWorks } from '../../../src/serve/api/setup-works.js'
import type { Services } from '../../../src/serve/services.js'
import { DEFAULT_TUI_STATE } from '../../../src/tui/state.js'
import { manifestWith, memoryTuiState, rulesEntry, tmEntry } from '../../tui/helpers.js'
import { own, send } from '../helpers.js'
import { fakeServices, startApi, type Api } from '../services.js'

// What the choice of a locale brings with it: its glossary, its memory and its
// rules, each only where this computer has none. The site is a fake that has
// all three for tr and de, and the computer one that remembers what it got.

let api: Api
let services: Services
let told: string[]
let errors: string[]
let has: { glossary: Record<string, number>; memory: Record<string, number>; rules: Set<string> }
/** Holds back each work until the test lets it go: "glossary tr". */
let gates: Map<string, { open: () => void; fail: (err: Error) => void; wait: Promise<void> }>
let order: string[]

function hold(...names: string[]): void {
  for (const name of names) {
    let open!: () => void
    let fail!: (err: Error) => void
    const wait = new Promise<void>((resolve, reject) => ((open = resolve), (fail = reject)))
    gates.set(name, { open, fail, wait })
  }
}
async function begins(name: string): Promise<void> {
  order.push(name)
  await gates.get(name)?.wait
}

async function start(patch: Partial<Services> = {}): Promise<void> {
  await api?.server.close()
  services = fakeServices({
    ...memoryTuiState(DEFAULT_TUI_STATE),
    localeConfigured: () => loadConfig().defaultLocale !== undefined,
    onError: (err) => void errors.push(err.message),
    glossaryCount: (locale) => has.glossary[locale] ?? 0,
    termCount: (locale) => has.glossary[locale] ?? 0,
    memoryCount: (locale) => has.memory[locale] ?? 0,
    hasLocaleRules: (locale) => has.rules.has(locale),
    dataClient: {
      manifest: vi.fn(async () => manifestWith({ tm: [tmEntry(), tmEntry({ slug: 'de' })], rules: [rulesEntry({ status: 'maintained' }), rulesEntry({ slug: 'de', status: 'maintained' }), rulesEntry({ slug: 'nl', status: 'draft' })] })),
      download: async () => { throw new Error('no download here') },
    },
    previewGlossarySync: vi.fn(async ({ locale }) => {
      await begins(`glossary ${locale}`)
      if (locale === 'nl') throw new Error('No glossary entries found for locale "nl"; existing cache left untouched')
      return { locale, entries: [], wouldRemove: [] }
    }),
    applyGlossarySync: vi.fn(({ locale }) => ((has.glossary[locale] = 513), { entries: 513, kept: 0, removed: [] })),
    planTmFetch: vi.fn(async (locale) => ({ locale, entry: tmEntry(), existing: 0, summary: [] })),
    runTmFetch: vi.fn(async ({ locale }, _client, { onProgress, signal } = {}) => {
      await onProgress?.({ phase: 'importing', done: 5000, total: 8000 })
      has.memory[locale] = 5000
      await begins(`memory ${locale}`)
      signal?.throwIfAborted()
      await onProgress?.({ phase: 'importing', done: 8000, total: 8000 })
      has.memory[locale] = 8000
      return { units: 8000, added: 8000, present: 0, projects: 3, ms: 1 }
    }),
    planRulesFetch: vi.fn(async (locale) => {
      await begins(`rules ${locale}`)
      return { locale, path: 'x', entry: rulesEntry(), text: '', state: 'new' as const, summary: [] }
    }),
    writeRulesFetch: vi.fn(async ({ locale }) => void has.rules.add(locale)),
    ...patch,
  })
  told = []
  services.changes.subscribe((what) => told.push(what))
  api = await startApi(services)
}

beforeEach(async () => {
  has = { glossary: {}, memory: {}, rules: new Set() }
  gates = new Map()
  order = []
  errors = []
  await start()
})
afterEach(async () => {
  for (const { open } of gates.values()) open()
  await api.server.close()
})

async function ask<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; value: T }> {
  const res = await send(api.port, path, { method, headers: { ...own(api.port), ...api.headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: res.status, value: JSON.parse(res.body) as T }
}
const choose = (locale: string) => ask<LocalesAnswer>('PUT', '/api/locale', { locale })
const again = (part: string) => ask<PartsAnswer>('POST', '/api/setup/parts', { part })
const parts = async () => (await ask<PartsAnswer>('GET', '/api/setup/parts')).value.parts
const settled = () => vi.waitFor(() => expect(services.busy.count()).toBe(0))
const HERE = { glossary: { state: 'here', count: 513 }, memory: { state: 'here', count: 8000 }, rules: { state: 'here' } }

describe('the choice of a locale', () => {
  it('fetches its glossary, memory and rules, and does not wait for them', async () => {
    hold('glossary tr', 'memory tr', 'rules tr')
    expect(await choose('tr')).toMatchObject({ status: 200, value: { current: 'tr', getting: ['glossary', 'memory', 'rules'] } })
    await vi.waitFor(() => expect(order.sort()).toEqual(['glossary tr', 'memory tr', 'rules tr']))
    // So that nobody stops the server over it.
    expect(services.busy.count()).toBe(3)
    expect(await parts()).toEqual({ glossary: { state: 'running' }, memory: { state: 'running', done: 5000, total: 8000 }, rules: { state: 'running' } })
    told.length = 0
    for (const name of ['glossary tr', 'memory tr', 'rules tr']) gates.get(name)!.open()
    await settled()
    expect(await parts()).toEqual(HERE)
    expect(told.filter((what) => what === 'setup')).toHaveLength(3)
    expect(services.loadTuiState().wizard.locales.tr?.confirmed.sort()).toEqual(['glossary', 'memory', 'rules'])
    expect((await ask<SetupAnswer>('GET', '/api/setup')).value.setup.steps).toMatchObject({ glossary: 'done', memory: 'done', rules: 'done' })
    expect(errors).toEqual([])
  })

  it('replaces nothing that is there, and asks for the rest', async () => {
    has.glossary.tr = 2
    has.rules.add('tr')
    expect((await choose('tr')).value.getting).toEqual(['memory'])
    await settled()
    expect(await parts()).toEqual({ ...HERE, glossary: { state: 'here', count: 2 } })
    expect(services.previewGlossarySync).not.toHaveBeenCalled()
    expect(services.planRulesFetch).not.toHaveBeenCalled()
    // Of one that has it all.
    expect((await choose('tr')).value).not.toHaveProperty('getting')
    expect(services.planTmFetch).toHaveBeenCalledTimes(1)
  })

  it('writes no glossary over terms that somebody has added during the download', async () => {
    hold('glossary tr')
    await choose('tr')
    has.glossary.tr = 1
    gates.get('glossary tr')!.open()
    await settled()
    expect(services.applyGlossarySync).not.toHaveBeenCalled()
    expect((await parts())!.glossary).toEqual({ state: 'here', count: 1 })
  })

  it('leaves out the memory that the person does without', async () => {
    saveConfig({ defaultLocale: 'tr' })
    await ask('POST', '/api/setup/skip', { step: 'memory' })
    expect((await choose('tr')).value.getting).toEqual(['glossary', 'rules'])
    await settled()
    expect((await parts())!.memory).toEqual({ state: 'declined' })
    // Until they ask for it.
    await again('memory')
    await settled()
    expect((await parts())!.memory).toEqual(HERE.memory)
  })

  it('says of a locale that has none that it has none, which is no fault', async () => {
    await choose('nl')
    await settled()
    // A draft is not what somebody without rules should begin with, and the
    // terminal app does not take it by itself either.
    expect(await parts()).toEqual({ glossary: { state: 'none' }, memory: { state: 'none' }, rules: { state: 'none', hasDraft: true } })
    expect(errors).toEqual([])
    expect(services.writeRulesFetch).not.toHaveBeenCalled()
    await choose('fr')
    await settled()
    expect((await parts())!.rules).toEqual({ state: 'none' })
  })

  it('does not ask again for what it knows not to be published, nor says that it comes, for a while', async () => {
    await choose('nl')
    await settled()
    await choose('tr')
    await settled()
    // The first time nobody knew.
    expect((await choose('nl')).value).not.toHaveProperty('getting')
    expect(order.filter((name) => name === 'glossary nl')).toHaveLength(1)
    expect((await parts())!.glossary).toEqual({ state: 'none' })
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61 * 60_000)
    onTestFinished(() => void vi.mocked(Date.now).mockRestore())
    expect((await choose('nl')).value.getting).toContain('glossary')
    await settled()
  })

  it('has nothing to say without a locale', async () => {
    expect((await ask('GET', '/api/setup/parts')).value).toEqual({})
    expect((await again('memory')).status).toBe(409)
  })
})

describe('a part that failed', () => {
  it('says why, holds nobody up, and can be asked for again by itself', async () => {
    hold('glossary tr')
    await choose('tr')
    gates.get('glossary tr')!.fail(new Error('GET https://translate.wordpress.org/x timed out after 20000ms'))
    await settled()
    expect(await parts()).toEqual({ ...HERE, glossary: { state: 'failed', problem: 'no-answer' } })
    gates.clear()
    expect((await again('glossary')).status).toBe(200)
    await settled()
    expect(await parts()).toEqual(HERE)
    expect(services.planTmFetch).toHaveBeenCalledTimes(1)
  })

  describe('is a memory that broke off part of the way', () => {
    const breakOff = async () => {
      hold('memory tr')
      await choose('tr')
      await vi.waitFor(() => expect(order).toContain('memory tr'))
      gates.get('memory tr')!.fail(Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' }))
      await settled()
      gates.clear()
    }
    const steps = async () => (await ask<SetupAnswer>('GET', '/api/setup')).value.setup.steps

    it('and is finished by a second try', async () => {
      await breakOff()
      expect((await parts())!.memory).toEqual({ state: 'failed', problem: 'disk', isIncomplete: true })
      expect((await steps()).memory).toBe('missing')
      await again('memory')
      await settled()
      expect((await parts())!.memory).toEqual(HERE.memory)
      expect((await steps()).memory).toBe('done')
      // Nothing is left to finish.
      expect((await choose('tr')).value).not.toHaveProperty('getting')
    })

    it('and by coming back to its locale, which another one has been chosen after', async () => {
      await breakOff()
      await choose('de')
      await settled()
      hold('memory tr')
      expect((await choose('tr')).value.getting).toEqual(['memory'])
      gates.get('memory tr')!.fail(new Error('GET https://x failed: no'))
      await settled()
      expect((await parts())!.memory).toEqual({ state: 'failed', problem: 'no-answer', isIncomplete: true })
      gates.clear()
      await choose('de')
      await choose('tr')
      await settled()
      expect((await parts())!.memory).toEqual(HERE.memory)
    })

    it('and by the next start of the server', async () => {
      await breakOff()
      const tuiState = services.loadTuiState()
      await start(memoryTuiState(tuiState))
      expect((await parts())!.memory).toEqual({ state: 'incomplete' })
      finishParts(services)
      await settled()
      expect((await parts())!.memory).toEqual(HERE.memory)
      expect(order.filter((name) => name.startsWith('memory'))).toHaveLength(2)
      // Nothing to do at any other start.
      finishParts(services)
      expect(services.busy.count()).toBe(0)
    })

    it('but not when nothing of it was written over a memory that is whole', async () => {
      has.memory.tr = 40
      saveConfig({ defaultLocale: 'tr' })
      vi.mocked(services.runTmFetch).mockRejectedValueOnce(new Error('GET https://x failed: no'))
      await ask('POST', '/api/setup/memory', { from: 'published' })
      await settled()
      expect((await parts())!.memory).toEqual({ state: 'here', count: 40 })
    })

    it('and is let be by who does without it', async () => {
      await breakOff()
      await ask('POST', '/api/setup/skip', { step: 'memory' })
      expect((await parts())!.memory).toEqual({ state: 'declined' })
      expect((await choose('tr')).value).not.toHaveProperty('getting')
    })
  })

  it('says why also for a memory that was declined and is wanted after all', async () => {
    saveConfig({ defaultLocale: 'tr' })
    await ask('POST', '/api/setup/skip', { step: 'memory' })
    vi.mocked(services.runTmFetch).mockRejectedValueOnce(new Error('GET https://x failed: no'))
    await again('memory')
    await settled()
    expect((await parts())!.memory).toEqual({ state: 'failed', problem: 'no-answer' })
  })

  it('is one that a run would have been changed by', async () => {
    let runs = 1
    await start({ liveRunCount: () => runs })
    expect((await choose('tr')).status).toBe(200)
    await settled()
    expect(await parts()).toEqual({ glossary: { state: 'failed', problem: 'run-going' }, memory: HERE.memory, rules: { state: 'failed', problem: 'run-going' } })
    runs = 0
    await again('rules')
    await settled()
    expect((await parts())!.rules).toEqual(HERE.rules)
  })

  it('is asked for by a name from the list', async () => {
    saveConfig({ defaultLocale: 'tr' })
    for (const part of ['locale', '', 5, undefined]) expect((await ask('POST', '/api/setup/parts', { part })).status).toBe(400)
    expect(order).toEqual([])
  })
})

describe('several at once', () => {
  it('begins each once, however often the button is pressed, and in how many windows', async () => {
    hold('glossary tr', 'memory tr', 'rules tr')
    const answers = await Promise.all([choose('tr'), choose('tr'), choose('tr')])
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
    expect((await again('glossary')).status).toBe(200)
    for (const { open } of gates.values()) open()
    await settled()
    expect(order.sort()).toEqual(['glossary tr', 'memory tr', 'rules tr'])
    expect(await parts()).toEqual(HERE)
  })

  it('has the parts of the next locale wait for those of the one before', async () => {
    hold('glossary tr', 'memory tr')
    await choose('tr')
    await vi.waitFor(() => expect(services.busy.count()).toBe(2))
    expect(await choose('de')).toMatchObject({ status: 200, value: { getting: ['glossary', 'memory', 'rules'] } })
    await vi.waitFor(async () => expect(await parts()).toEqual({ glossary: { state: 'waiting' }, memory: { state: 'waiting' }, rules: HERE.rules }))
    gates.get('glossary tr')!.open()
    await vi.waitFor(async () => expect(await parts()).toMatchObject({ glossary: HERE.glossary, memory: { state: 'waiting' } }))
    gates.get('memory tr')!.open()
    await vi.waitFor(async () => expect(await parts()).toEqual(HERE))
    // Each was kept for the locale it was fetched for.
    expect(has).toEqual({ glossary: { tr: 513, de: 513 }, memory: { tr: 8000, de: 8000 }, rules: new Set(['tr', 'de']) })
    expect(services.loadTuiState().wizard.locales.de?.confirmed.sort()).toEqual(['glossary', 'memory', 'rules'])
  })

  it('does not fetch what has come by another way while it waited', async () => {
    hold('glossary tr')
    await choose('tr')
    await choose('de')
    expect((await parts())!.glossary).toEqual({ state: 'waiting' })
    has.glossary.de = 7
    gates.get('glossary tr')!.open()
    await settled()
    expect((await parts())!.glossary).toEqual({ state: 'here', count: 7 })
    expect(order).not.toContain('glossary de')
  })

  it('forgets a locale that was only passed on the way', async () => {
    hold('glossary tr', 'memory tr', 'rules tr')
    await choose('tr')
    await choose('de')
    await choose('tr')
    expect(await parts()).toMatchObject({ glossary: { state: 'running' }, memory: { state: 'running' }, rules: { state: 'running' } })
    for (const { open } of gates.values()) open()
    await settled()
    expect(order.sort()).toEqual(['glossary tr', 'memory tr', 'rules tr'])
    expect(has.memory).toEqual({ tr: 8000 })
  })

  // One process has the database for as long as it writes a file into it.
  it('waits for a file that is being added, and is refused to nobody', async () => {
    saveConfig({ defaultLocale: 'tr' })
    const path = join(services.workingFolder(), 'large.tmx')
    writeFileSync(path, `<tmx version="1.4"><header srclang="en"/><body>${Array.from({ length: 40_000 }, (_, i) => `<tu><tuv xml:lang="en"><seg>Save ${i}</seg></tuv><tuv xml:lang="tr"><seg>Kaydet ${i}</seg></tuv></tu>`).join('')}</body></tmx>`)
    expect((await ask('POST', '/api/setup/memory', { from: 'file', fileId: services.files.issue(path).id })).status).toBe(200)
    expect((await choose('de')).status).toBe(200)
    expect(await parts()).toMatchObject({ glossary: { state: 'waiting' }, memory: { state: 'waiting' } })
    // Whoever adds something by hand is still told, as before.
    expect((await ask('POST', '/api/setup/glossary', { from: 'wporg' })).status).toBe(409)
    await vi.waitFor(async () => expect(await parts()).toEqual(HERE), { timeout: 15_000 })
  })

  it('begins nothing more once the server ends, and stops what goes on', async () => {
    hold('glossary tr', 'memory tr', 'rules tr')
    await choose('tr')
    await vi.waitFor(() => expect(order).toHaveLength(3))
    await choose('de')
    stopWorks(services)
    for (const { open } of gates.values()) open()
    await settled()
    expect(order.some((name) => name.endsWith('de'))).toBe(false)
    expect(services.applyGlossarySync).not.toHaveBeenCalled()
    expect(services.writeRulesFetch).not.toHaveBeenCalled()
    expect(has.memory).toEqual({ tr: 5000 })
    expect(errors).toEqual([])
  })
})

it('tells Home which of the missing are on their way', async () => {
  const setup = async () => (await ask<SystemInfo>('GET', '/api/system/info')).value.setup
  hold('glossary tr', 'memory tr', 'rules tr')
  await choose('tr')
  await vi.waitFor(() => expect(order).toHaveLength(3))
  // A piece of the memory is in, which is not all of it.
  expect(await setup()).toMatchObject({ steps: { glossary: 'missing', memory: 'missing', rules: 'missing' }, coming: ['glossary', 'memory', 'rules'] })
  await choose('de')
  expect((await setup()).coming).toEqual(['glossary', 'memory', 'rules'])
  for (const { open } of gates.values()) open()
  await vi.waitFor(async () => expect(await parts()).toEqual(HERE))
  expect(await setup()).not.toHaveProperty('coming')
})
