import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG } from '../../src/config.js'
import { parseManifest } from '../../src/data/manifest.js'
import type { AgentStatus } from '../../src/agent/discover.js'
import type { DataClient } from '../../src/data/download.js'
import { runSetup, type SetupDeps, type SetupStepResult } from '../../src/setup/run.js'
import { DEFAULT_TUI_STATE, type TuiState } from '../../src/tui/state.js'
import type { PolyglotsConfig, ReviewProvider, Secrets } from '../../src/types.js'

const agent = (provider: ReviewProvider, usable: boolean, reason?: string): AgentStatus =>
  ({ provider, usable, ...(reason === undefined ? {} : { reason }) }) as AgentStatus

const emptyManifest = parseManifest({ schema: 1, generated: '2026-12-14T00:00:00Z', tm: [], rules: [] })

// Fakes for every side effect. The glossary is reported as synced and the
// manifest lists nothing, so the data steps settle without a download and
// these tests read only the locale, provider and keys steps.
function deps(over: { config?: Partial<PolyglotsConfig>; secrets?: Secrets; agents?: AgentStatus[] } = {}) {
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
    discoverAgents: vi.fn(async () => over.agents ?? [agent('claude', true)]),
    syncGlossary: vi.fn(async () => ({ entries: 10, kept: 0, removed: [] })),
    dataClient: { manifest: async () => emptyManifest, download: vi.fn() } as unknown as DataClient,
    confirmMemory: vi.fn(async () => undefined),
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
    expect(step(report.steps, 'locale').detail).toContain('--locale tr')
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
