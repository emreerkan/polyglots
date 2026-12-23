import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { download } from '../../src/data/download.js'
import { dbFile } from '../../src/paths.js'
import { localeRulesFile } from '../../src/rules/load.js'
import { openDb } from '../../src/storage/db.js'
import { memoryCount } from '../../src/tui/setup.js'
import { localeWizard } from '../../src/tui/state.js'
import { bytes, serve, type TestServer } from '../data/server.js'
import { DEFAULT_CONFIG } from '../../src/config.js'
import { parseManifest } from '../../src/data/manifest.js'
import type { AgentStatus } from '../../src/agent/discover.js'
import type { DataClient } from '../../src/data/download.js'
import { runSetup, type SetupDeps, type SetupStepResult } from '../../src/setup/run.js'
import { DEFAULT_TUI_STATE, type TuiState } from '../../src/tui/state.js'
import type { PolyglotsConfig, ReviewProvider, Secrets } from '../../src/types.js'
import type { AntigravityApplyResult, AntigravityPlan, FixStep } from '../../src/agent/antigravity-setup.js'

// A plan with everything in place unless a test says otherwise. The real one
// reads agy's files under a home; these tests are about which step carries it.
const agyPlan = (over: { server?: Partial<AntigravityPlan['server']>; rules?: Partial<AntigravityPlan['rules']> } = {}): AntigravityPlan => ({
  server: { state: 'ok', argv: ['agy', 'mcp', 'add', '--env', 'POLYGLOTS_LOCALE=tr', 'polyglots', '/opt/node', '/opt/server.js'], ...over.server },
  rules: { state: 'ok', missing: [], file: '/h/.gemini/antigravity-cli/settings.json', json: '{}', ...over.rules },
})

// Installed unless a test says otherwise: an agent with no path is one the
// probe could not find at all.
const agent = (provider: ReviewProvider, usable: boolean, reason?: string, installed = true): AgentStatus =>
  ({ provider, usable, ...(installed ? { path: `/bin/${provider}` } : {}), ...(reason === undefined ? {} : { reason }) }) as AgentStatus

const emptyManifest = parseManifest({ schema: 1, generated: '2026-12-14T00:00:00Z', tm: [], rules: [] })

// Fakes for every side effect. The glossary is reported as synced and the
// manifest lists nothing, so the data steps settle without a download and
// these tests read only the locale, provider and keys steps.
function deps(
  over: {
    config?: Partial<PolyglotsConfig>
    secrets?: Secrets
    agents?: AgentStatus[]
    chosen?: boolean
    plan?: AntigravityPlan
    consent?: boolean | undefined
  } = {},
) {
  let config: PolyglotsConfig = { ...DEFAULT_CONFIG, ...over.config } as PolyglotsConfig
  let state: TuiState = DEFAULT_TUI_STATE
  const saved: Partial<PolyglotsConfig>[] = []
  const d = {
    config: () => config,
    secrets: () => over.secrets ?? {},
    saveConfig: vi.fn((patch: Partial<PolyglotsConfig>) => {
      saved.push(patch)
      config = { ...config, ...patch }
      return config
    }),
    providerChosen: () => over.chosen ?? false,
    discoverAgents: vi.fn(async () => over.agents ?? [agent('claude', true)]),
    antigravityPlan: vi.fn((_locale: string) => over.plan ?? agyPlan()),
    syncGlossary: vi.fn(async () => ({ entries: 10, kept: 0, removed: [] })),
    dataClient: { manifest: async () => emptyManifest, download: vi.fn() } as unknown as DataClient,
    confirmMemory: vi.fn(async () => undefined),
    confirmAgentSetup: vi.fn(async (_steps: FixStep[]): Promise<boolean | undefined> => over.consent),
    applyAntigravitySetup: vi.fn(async (_plan: AntigravityPlan): Promise<AntigravityApplyResult> => ({ server: { state: 'done' }, rules: { state: 'done', file: '/h/.gemini/antigravity-cli/settings.json' } })),
    progress: vi.fn(),
    loadTuiState: () => state,
    saveTuiState: vi.fn((s: TuiState) => {
      state = s
    }),
  } satisfies SetupDeps
  return { d, saved }
}

const step = (steps: SetupStepResult[], name: string): SetupStepResult => steps.find((s) => s.step === name)!

describe('runSetup: locale', () => {
  it('saves the locale when none is set', async () => {
    const { d, saved } = deps()
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(saved).toContainEqual({ defaultLocale: 'tr' })
    expect(step(report.steps, 'locale')).toMatchObject({ state: 'done', required: true })
    expect(step(report.steps, 'locale').detail).toContain('saved as defaultLocale')
    expect('defaultLocale' in report).toBe(false)
  })

  it('keeps a different defaultLocale', async () => {
    const { d, saved } = deps({ config: { defaultLocale: 'de' } })
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(saved.some((p) => 'defaultLocale' in p)).toBe(false)
    expect(report.defaultLocale).toBe('de')
    expect(report.locale).toBe('tr')
    expect(step(report.steps, 'locale').state).toBe('done')
    expect(step(report.steps, 'locale').detail).toBe('tr (defaultLocale stays de)')
  })

  it('returns the steps in the wizard order', async () => {
    const { d } = deps()
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(report.steps.map((s) => s.step)).toEqual(['locale', 'provider', 'keys', 'glossary', 'memory', 'rules'])
  })
})

describe('runSetup: provider', () => {
  it('keeps a usable configured agent', async () => {
    const { d, saved } = deps({ config: { reviewProvider: 'codex' }, agents: [agent('claude', true), agent('codex', true)] })
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(saved.some((p) => 'reviewProvider' in p)).toBe(false)
    expect(step(report.steps, 'provider')).toMatchObject({ state: 'done' })
    expect(step(report.steps, 'provider').detail).toContain('codex')
    expect(d.discoverAgents).toHaveBeenCalledWith({ refresh: true, account: true })
  })

  it('replaces an unusable configured agent', async () => {
    const { d, saved } = deps({ agents: [agent('claude', false, 'not signed in'), agent('antigravity', true), agent('codex', true)] })
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(saved).toContainEqual({ reviewProvider: 'antigravity' })
    const detail = step(report.steps, 'provider').detail
    expect(detail).toContain('claude')
    expect(detail).toContain('antigravity')
    expect(step(report.steps, 'provider').state).toBe('done')
  })

  it('keeps a chosen agent that is installed but failed its probe', async () => {
    const { d, saved } = deps({ chosen: true, config: { reviewProvider: 'codex' }, agents: [agent('claude', true), agent('codex', false, 'timed out')] })
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(saved.some((p) => 'reviewProvider' in p)).toBe(false)
    const s = step(report.steps, 'provider')
    expect(s).toMatchObject({ state: 'missing', fix: 'polyglots setup --provider claude' })
    expect(s.detail).toContain('timed out')
  })

  it('replaces a chosen agent that is not installed', async () => {
    const { d, saved } = deps({ chosen: true, config: { reviewProvider: 'codex' }, agents: [agent('claude', true), agent('codex', false, 'not installed', false)] })
    await runSetup({ locale: 'tr', yes: true }, d)
    expect(saved).toContainEqual({ reviewProvider: 'claude' })
  })

  it('reports no usable agent', async () => {
    const { d } = deps({ agents: [agent('claude', false, 'not installed'), agent('antigravity', false, 'not signed in'), agent('codex', false, 'too old')] })
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    const s = step(report.steps, 'provider')
    expect(s).toMatchObject({ state: 'missing', required: true, fix: 'polyglots doctor' })
    for (const reason of ['not installed', 'not signed in', 'too old']) expect(s.detail).toContain(reason)
    expect(report.ready).toBe(false)
  })

  it('--provider saves a usable agent', async () => {
    const { d, saved } = deps({ agents: [agent('claude', true), agent('codex', true)] })
    const report = await runSetup({ locale: 'tr', provider: 'codex', yes: true }, d)
    expect(saved).toContainEqual({ reviewProvider: 'codex' })
    expect(step(report.steps, 'provider').state).toBe('done')
  })

  it('--provider is refused when not usable', async () => {
    const { d, saved } = deps({ agents: [agent('claude', true), agent('codex', false, 'not signed in')] })
    const report = await runSetup({ locale: 'tr', provider: 'codex', yes: true }, d)
    expect(saved.some((p) => 'reviewProvider' in p)).toBe(false)
    const s = step(report.steps, 'provider')
    expect(s.state).toBe('missing')
    expect(s.detail).toContain('not signed in')
    expect(report.ready).toBe(false)
  })

  describe('antigravity steps', () => {
    const missingBoth = agyPlan({
      server: { state: 'missing' },
      rules: { state: 'missing', missing: ['mcp(polyglots/tm_lookup)'], json: '{"permissions":{"allow":["mcp(polyglots/tm_lookup)"]}}' },
    })

    it('gives the filled-in command and rules when a chosen antigravity is not set up', async () => {
      const { d } = deps({
        chosen: true,
        config: { reviewProvider: 'antigravity' },
        agents: [agent('claude', false, 'not installed', false), agent('antigravity', false, 'antigravity is missing permission rules')],
        plan: missingBoth,
      })
      const report = await runSetup({ locale: 'tr', yes: true }, d)
      const s = step(report.steps, 'provider')
      expect(s.state).toBe('missing')
      expect(d.antigravityPlan).toHaveBeenCalledWith('tr')
      expect(s.fixSteps?.map((f) => f.command ?? f.file)).toEqual([
        'agy mcp add --env POLYGLOTS_LOCALE=tr polyglots "/opt/node" "/opt/server.js"',
        '/h/.gemini/antigravity-cli/settings.json',
      ])
      expect(typeof s.fix).toBe('string')
    })

    it('gives them when no agent is usable and antigravity is installed', async () => {
      const { d } = deps({ agents: [agent('claude', false, 'not installed', false), agent('antigravity', false, 'not set up')], plan: missingBoth })
      const s = step((await runSetup({ locale: 'tr', yes: true }, d)).steps, 'provider')
      expect(s.state).toBe('missing')
      expect(s.fixSteps).toHaveLength(2)
    })

    it('stays ready with a stale locale, and says how to register again', async () => {
      const plan = agyPlan({ server: { state: 'stale-locale', registeredLocale: 'de' } })
      const { d } = deps({ chosen: true, config: { reviewProvider: 'antigravity' }, agents: [agent('antigravity', true)], plan })
      const report = await runSetup({ locale: 'tr', yes: true }, d)
      const s = step(report.steps, 'provider')
      expect(s.state).toBe('done')
      expect(report.ready).toBe(true)
      expect(s.fixSteps?.[0]?.title).toContain('de')
      expect(s.fixSteps?.[0]?.command).toContain('POLYGLOTS_LOCALE=tr')
    })

    // Consent, as for the memory: true applies, false and no answer print
    // the steps as before. Nothing is changed in agy's files without a yes.
    it('applies the plan with consent, checks again, and is done', async () => {
      const after = [agent('claude', false, 'not installed', false), agent('antigravity', true)]
      const { d } = deps({
        chosen: true,
        config: { reviewProvider: 'antigravity' },
        agents: [agent('claude', false, 'not installed', false), agent('antigravity', false, 'not set up')],
        plan: missingBoth,
        consent: true,
      })
      d.discoverAgents.mockImplementationOnce(async () => [agent('claude', false, 'not installed', false), agent('antigravity', false, 'not set up')])
      d.discoverAgents.mockImplementation(async () => after)
      d.antigravityPlan.mockImplementationOnce(() => missingBoth).mockImplementation(() => agyPlan())
      const report = await runSetup({ locale: 'tr', yes: false }, d)
      const s = step(report.steps, 'provider')
      expect(d.confirmAgentSetup).toHaveBeenCalledTimes(1)
      expect(d.confirmAgentSetup.mock.calls[0]![0]).toHaveLength(2)
      expect(d.applyAntigravitySetup).toHaveBeenCalledWith(missingBoth)
      expect(d.discoverAgents).toHaveBeenCalledTimes(2)
      expect(s.state).toBe('done')
      expect('fixSteps' in s).toBe(false)
      expect(report.ready).toBe(true)
      expect(d.progress).toHaveBeenCalledWith(expect.stringContaining('Registered the polyglots tools with agy'))
    })

    it.each([false, undefined])('prints the steps and changes nothing when the answer is %s', async (consent) => {
      const { d } = deps({ chosen: true, config: { reviewProvider: 'antigravity' }, agents: [agent('antigravity', false, 'not set up')], plan: missingBoth, consent })
      const s = step((await runSetup({ locale: 'tr', yes: false }, d)).steps, 'provider')
      expect(d.applyAntigravitySetup).not.toHaveBeenCalled()
      expect(s.fixSteps).toHaveLength(2)
    })

    it('keeps the steps still left when part of the apply failed, and says what went wrong', async () => {
      const stillRules = agyPlan({ rules: missingBoth.rules })
      const { d } = deps({ chosen: true, config: { reviewProvider: 'antigravity' }, agents: [agent('antigravity', false, 'not set up')], plan: missingBoth, consent: true })
      d.antigravityPlan.mockImplementationOnce(() => missingBoth).mockImplementation(() => stillRules)
      d.applyAntigravitySetup.mockImplementation(async () => ({
        server: { state: 'done' },
        rules: { state: 'failed', file: '/h/.gemini/antigravity-cli/settings.json', detail: 'settings.json is not valid JSON, so it was left as it is' },
      }))
      const s = step((await runSetup({ locale: 'tr', yes: false }, d)).steps, 'provider')
      expect(s.state).toBe('missing')
      expect(s.fixSteps?.map((f) => f.file)).toEqual(['/h/.gemini/antigravity-cli/settings.json'])
      expect(d.progress).toHaveBeenCalledWith(expect.stringContaining('not valid JSON'))
    })

    it('does not ask when there is nothing to do', async () => {
      const { d } = deps({ chosen: true, config: { reviewProvider: 'antigravity' }, agents: [agent('antigravity', true)], consent: true })
      await runSetup({ locale: 'tr', yes: false }, d)
      expect(d.confirmAgentSetup).not.toHaveBeenCalled()
      expect(d.applyAntigravitySetup).not.toHaveBeenCalled()
    })

    it('adds nothing when antigravity is set up, or is not the reviewer', async () => {
      const set = deps({ chosen: true, config: { reviewProvider: 'antigravity' }, agents: [agent('antigravity', true)] })
      expect('fixSteps' in step((await runSetup({ locale: 'tr', yes: true }, set.d)).steps, 'provider')).toBe(false)
      const other = deps({ agents: [agent('claude', true), agent('antigravity', false, 'not set up')], plan: missingBoth })
      expect('fixSteps' in step((await runSetup({ locale: 'tr', yes: true }, other.d)).steps, 'provider')).toBe(false)
    })
  })

  it('none skips discovery', async () => {
    const { d } = deps({ config: { reviewProvider: 'none' } })
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(d.discoverAgents).not.toHaveBeenCalled()
    const s = step(report.steps, 'provider')
    expect(s.state).toBe('done')
    expect(s.detail).toContain('rules only')
    expect(s.detail).toContain('--provider')
  })

  it('local skips discovery', async () => {
    const { d } = deps({ config: { reviewProvider: 'local' } })
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(d.discoverAgents).not.toHaveBeenCalled()
    expect(step(report.steps, 'provider').state).toBe('done')
    expect(step(report.steps, 'provider').detail).toContain('local model')
  })
})

describe('runSetup: keys', () => {
  it('is done with a DeepL key', async () => {
    const { d } = deps({ secrets: { DEEPL_API_KEY: 'k' } })
    expect(step((await runSetup({ locale: 'tr', yes: true }, d)).steps, 'keys').state).toBe('done')
  })

  it('is done with draft engine none', async () => {
    const { d } = deps({ config: { defaultDraftEngine: 'none' } })
    expect(step((await runSetup({ locale: 'tr', yes: true }, d)).steps, 'keys').state).toBe('done')
  })

  it('is missing otherwise, and optional', async () => {
    const { d } = deps()
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    const s = step(report.steps, 'keys')
    expect(s).toMatchObject({ state: 'missing', required: false, fix: 'polyglots config set-key DEEPL_API_KEY' })
    expect(s.detail).toContain('translate')
    expect(report.ready).toBe(true)
  })
})

// The data steps against a local server and the real download, as the
// tm fetch and rules fetch tests do, so a test can say both what landed and
// that nothing was fetched when nothing should have been.
describe('runSetup: glossary, memory and rules', () => {
  const fixtures = fileURLToPath(new URL('../fixtures/', import.meta.url))
  let server: TestServer
  let rulesText: Buffer
  let manifestJson: { schema: number; generated: string; tm: Record<string, unknown>[]; rules: Record<string, unknown>[] }

  beforeEach(async () => {
    const gz = await readFile(join(fixtures, 'data', 'tr_TR.tmx.gz'))
    rulesText = await readFile(join(fixtures, 'locale', 'tr_TR.yaml'))
    server = await serve({ '/tr_TR.tmx.gz': bytes(gz), '/tr.yaml': bytes(rulesText) })
    manifestJson = JSON.parse(await readFile(join(fixtures, 'data', 'index.json'), 'utf8'))
    manifestJson.tm[0]!.url = server.url('/tr_TR.tmx.gz')
    manifestJson.rules = [
      {
        locale: 'tr_TR',
        slug: 'tr',
        url: server.url('/tr.yaml'),
        sha512: createHash('sha512').update(rulesText).digest('hex'),
        schema: 2,
        minPolyglots: '0.1.0',
        status: 'maintained',
        maintainers: ['emreerkan'],
      },
    ]
  })

  afterEach(async () => {
    await server.close()
  })

  function dataDeps(over: { confirm?: boolean | undefined; manifest?: () => Promise<unknown>; sync?: () => Promise<unknown> } = {}) {
    const { d } = deps({ config: { defaultLocale: 'tr' } })
    const client = {
      manifest: vi.fn(over.manifest ?? (async () => parseManifest(manifestJson))),
      download: vi.fn(download),
    }
    return {
      ...d,
      dataClient: client as unknown as DataClient,
      confirmMemory: vi.fn(async () => ('confirm' in over ? over.confirm : true)),
      // The default sync writes a row, as the real one does, so a second run
      // finds the glossary held.
      syncGlossary: vi.fn(
        over.sync ??
          (async () => {
            seedGlossary()
            return { entries: 1, kept: 0, removed: [] }
          }),
      ) as unknown as SetupDeps['syncGlossary'] & ReturnType<typeof vi.fn>,
      client,
    }
  }

  const seedGlossary = () => {
    const db = openDb(dbFile())
    try {
      db.prepare("INSERT INTO glossary (locale, source_term, translation, updated_at) VALUES ('tr', 'post', 'yazı', '2026-12-14')").run()
    } finally {
      db.close()
    }
  }

  it('glossary held: no sync', async () => {
    seedGlossary()
    const d = dataDeps()
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(d.syncGlossary).not.toHaveBeenCalled()
    expect(step(report.steps, 'glossary').state).toBe('done')
  })

  it('glossary sync fails', async () => {
    const d = dataDeps({ sync: async () => Promise.reject(new Error('offline')) })
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(step(report.steps, 'glossary')).toMatchObject({ state: 'missing', required: true, detail: 'offline', fix: 'polyglots glossary sync --locale tr' })
    expect(report.ready).toBe(false)
  })

  it('memory fetched when confirmed', async () => {
    const d = dataDeps({ confirm: true })
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(step(report.steps, 'memory').state).toBe('done')
    expect(memoryCount('tr')).toBeGreaterThan(0)
    expect(d.progress).toHaveBeenCalled()
  })

  it('memory declined is skipped and recorded', async () => {
    const d = dataDeps({ confirm: false })
    const report = await runSetup({ locale: 'tr', yes: false }, d)
    expect(step(report.steps, 'memory').state).toBe('skipped')
    expect(localeWizard(d.loadTuiState(), 'tr').skipped).toContain('memory')
    expect(memoryCount('tr') ?? 0).toBe(0)
  })

  it('memory cannot ask: missing with the fix', async () => {
    const d = dataDeps({ confirm: undefined })
    const report = await runSetup({ locale: 'tr', yes: false }, d)
    expect(step(report.steps, 'memory')).toMatchObject({ state: 'missing', required: false, fix: 'polyglots tm fetch tr --yes' })
    expect(d.client.download).not.toHaveBeenCalledWith(expect.stringContaining('tmx'), expect.anything())
  })

  it('memory skipped earlier is not asked again', async () => {
    const d = dataDeps({ confirm: false })
    await runSetup({ locale: 'tr', yes: false }, d)
    d.confirmMemory.mockClear()
    const report = await runSetup({ locale: 'tr', yes: false }, d)
    expect(d.confirmMemory).not.toHaveBeenCalled()
    expect(step(report.steps, 'memory').state).toBe('skipped')
  })

  it('offline manifest leaves memory and rules unknown and still ready', async () => {
    seedGlossary()
    const d = dataDeps({ manifest: async () => Promise.reject(new Error('getaddrinfo ENOTFOUND')) })
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(step(report.steps, 'memory').state).toBe('unknown')
    expect(step(report.steps, 'rules').state).toBe('unknown')
    expect(step(report.steps, 'rules').detail).toContain('ENOTFOUND')
    expect(report.ready).toBe(true)
  })

  it('does not read the manifest when memory and rules are held', async () => {
    const d = dataDeps()
    await runSetup({ locale: 'tr', yes: true }, d)
    d.client.manifest.mockClear()
    await runSetup({ locale: 'tr', yes: true }, d)
    expect(d.client.manifest).not.toHaveBeenCalled()
  })

  it('reads the manifest once', async () => {
    const d = dataDeps()
    await runSetup({ locale: 'tr', yes: true }, d)
    expect(d.client.manifest).toHaveBeenCalledTimes(1)
  })

  it('rules written when maintained', async () => {
    const d = dataDeps()
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(step(report.steps, 'rules').state).toBe('done')
    expect(await readFile(localeRulesFile('tr'))).toEqual(rulesText)
  })

  it('rules file kept', async () => {
    const path = localeRulesFile('tr')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, 'mine: true\n')
    const d = dataDeps()
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(step(report.steps, 'rules').state).toBe('done')
    expect(await readFile(path, 'utf8')).toBe('mine: true\n')
    expect(d.client.download).not.toHaveBeenCalledWith(expect.stringContaining('tr.yaml'), expect.anything())
  })

  it('no maintained rules: missing, optional, no fix', async () => {
    manifestJson.rules = []
    const d = dataDeps()
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    const s = step(report.steps, 'rules')
    expect(s).toMatchObject({ state: 'missing', required: false })
    expect(s.fix).toBeUndefined()
    expect(s.detail).toContain('built-in checks still run')
  })

  it('does not rewrite tui.json when only the order of a list differs', async () => {
    const d = dataDeps()
    await runSetup({ locale: 'tr', yes: true }, d)
    const state = d.loadTuiState()
    const own = localeWizard(state, 'tr')
    d.saveTuiState({
      ...state,
      wizard: { ...state.wizard, confirmed: [...state.wizard.confirmed].reverse(), locales: { ...state.wizard.locales, tr: { ...own, confirmed: [...own.confirmed].reverse() } } },
    })
    d.saveTuiState.mockClear()
    await runSetup({ locale: 'tr', yes: true }, d)
    expect(d.saveTuiState).not.toHaveBeenCalled()
  })

  it('records confirmed steps', async () => {
    const d = dataDeps()
    await runSetup({ locale: 'tr', yes: true }, d)
    expect(localeWizard(d.loadTuiState(), 'tr').confirmed).toEqual(expect.arrayContaining(['glossary', 'memory', 'rules']))
  })

  it('second run does nothing', async () => {
    const d = dataDeps()
    await runSetup({ locale: 'tr', yes: true }, d)
    d.syncGlossary.mockClear()
    d.confirmMemory.mockClear()
    d.client.download.mockClear()
    d.saveTuiState.mockClear()
    d.saveConfig.mockClear()
    const report = await runSetup({ locale: 'tr', yes: true }, d)
    expect(d.syncGlossary).not.toHaveBeenCalled()
    expect(d.confirmMemory).not.toHaveBeenCalled()
    expect(d.client.download).not.toHaveBeenCalled()
    expect(d.saveTuiState).not.toHaveBeenCalled()
    expect(d.saveConfig).not.toHaveBeenCalled()
    expect(report.steps.every((s) => s.state === 'done' || s.step === 'keys')).toBe(true)
  })
})
