import { usableProviders, type AgentStatus } from '../agent/discover.js'
import type { SyncGlossaryResult } from '../commands/glossary-sync.js'
import type { TmFetchPlan } from '../commands/tm-fetch.js'
import type { DataClient } from '../data/download.js'
import { glossaryCount } from '../tui/setup.js'
import { SETUP_STEPS, type SetupStep, type TuiState } from '../tui/state.js'
import type { Locale, PolyglotsConfig, ReviewProvider, Secrets } from '../types.js'

// The TUI wizard's work, for someone with no terminal: an agent following the
// AI page, or a person scripting an install. Every side effect comes in
// through SetupDeps, so the CLI wires the real ones and the tests fake them,
// and the order and the rules of each step live here once.
//
// Only the locale, the reviewer and the glossary are required, because a
// review refuses to start without them. The keys, the memory and the rules
// make it better but not possible: most locales have no published memory or
// rules, and only translate needs a key. A setup that failed on any of those
// would tell most people their install is broken when it is not.

export type SetupStepState = 'done' | 'missing' | 'skipped' | 'unknown'

export interface SetupStepResult {
  step: SetupStep
  state: SetupStepState
  required: boolean
  detail: string
  fix?: string
}

export interface SetupReport {
  locale: Locale
  /** Set only when config names another locale, which setup leaves alone. */
  defaultLocale?: string
  ready: boolean
  steps: SetupStepResult[]
}

export interface SetupOptions {
  locale: Locale
  provider?: ReviewProvider
  yes: boolean
}

export interface SetupDeps {
  config: () => PolyglotsConfig
  secrets: () => Secrets
  saveConfig: (patch: Partial<PolyglotsConfig>) => PolyglotsConfig
  discoverAgents: (opts: { refresh: true; account: true }) => Promise<AgentStatus[]>
  syncGlossary: (opts: { locale: Locale }) => Promise<SyncGlossaryResult>
  dataClient: DataClient
  /** True to fetch, false when the person said no, undefined when nobody can be asked. */
  confirmMemory: (plan: TmFetchPlan) => Promise<boolean | undefined>
  progress: (line: string) => void
  loadTuiState: () => TuiState
  saveTuiState: (state: TuiState) => void
}

const REQUIRED: readonly SetupStep[] = ['locale', 'provider', 'glossary']

type Outcome = Omit<SetupStepResult, 'step' | 'required'>

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export async function runSetup(opts: SetupOptions, deps: SetupDeps): Promise<SetupReport> {
  const { locale } = opts
  const outcomes = {} as Record<SetupStep, Outcome>
  let otherDefault: string | undefined

  // A different defaultLocale is the person's own choice, made for the files
  // they usually review, so it is not overwritten by a setup run for another
  // locale. That locale's data is set up all the same, and the report says
  // how to reach it.
  const configured = deps.config().defaultLocale
  if (configured === undefined) {
    deps.saveConfig({ defaultLocale: locale })
    outcomes.locale = { state: 'done', detail: `${locale} (saved as defaultLocale)` }
  } else if (configured === locale) {
    outcomes.locale = { state: 'done', detail: locale }
  } else {
    otherDefault = configured
    outcomes.locale = { state: 'done', detail: `${locale} (defaultLocale stays ${configured}; pass --locale ${locale})` }
  }

  outcomes.provider = await providerStep(opts, deps)
  outcomes.keys = keysStep(deps)
  outcomes.glossary = await glossaryStep(locale, deps)
  outcomes.memory = { state: 'unknown', detail: '' }
  outcomes.rules = { state: 'unknown', detail: '' }

  const steps = SETUP_STEPS.map((step) => ({ step, required: REQUIRED.includes(step), ...outcomes[step] }))
  return {
    locale,
    ...(otherDefault === undefined ? {} : { defaultLocale: otherDefault }),
    ready: steps.every((s) => !s.required || s.state === 'done'),
    steps,
  }
}

async function providerStep(opts: SetupOptions, deps: SetupDeps): Promise<Outcome> {
  const configured = deps.config().reviewProvider
  // Chosen on purpose, and nothing for discovery to find: doctor skips
  // discovery for none for the same reason, since it spawns every agent CLI.
  // A flag still wins, since it is the newer choice.
  if (opts.provider === undefined && configured === 'none') {
    return { state: 'done', detail: 'none: reviews run the rules only; pass --provider <agent> to review with an agent' }
  }
  if (opts.provider === undefined && configured === 'local') {
    return { state: 'done', detail: 'local model (experimental); pass --provider <agent> to review with an agent' }
  }
  const agents = await deps.discoverAgents({ refresh: true, account: true })
  const usable = usableProviders(agents)
  const reasons = agents.filter((a) => !a.usable).map((a) => `${a.provider}: ${a.reason ?? 'not usable'}`)

  if (opts.provider !== undefined) {
    if (!usable.includes(opts.provider)) {
      const why = agents.find((a) => a.provider === opts.provider)?.reason ?? 'not usable'
      return { state: 'missing', detail: `${opts.provider}: ${why}`, fix: 'polyglots doctor' }
    }
    if (configured !== opts.provider) deps.saveConfig({ reviewProvider: opts.provider })
    return { state: 'done', detail: opts.provider }
  }
  if (usable.includes(configured as ReviewProvider)) return { state: 'done', detail: configured }
  // A configured agent that cannot run is not a choice still in force: every
  // review would stop on it. The first usable one replaces it, and the output
  // names both so the change is never silent.
  const first = usable[0]
  if (first === undefined) return { state: 'missing', detail: `no usable agent (${reasons.join('; ')})`, fix: 'polyglots doctor' }
  deps.saveConfig({ reviewProvider: first })
  const was = agents.find((a) => a.provider === configured)?.reason
  return { state: 'done', detail: `${first} (${configured} ${was ?? 'is not usable'}, so ${first} is used)` }
}

function keysStep(deps: SetupDeps): Outcome {
  const secrets = deps.secrets()
  const engine = deps.config().defaultDraftEngine
  if (secrets.DEEPL_API_KEY?.trim() || secrets.OPENAI_API_KEY?.trim()) return { state: 'done', detail: 'set' }
  if (engine === 'local' || engine === 'none') return { state: 'done', detail: `draft engine ${engine}, no key needed` }
  return { state: 'missing', detail: 'none set; only translate needs one', fix: 'polyglots config set-key DEEPL_API_KEY' }
}

async function glossaryStep(locale: Locale, deps: SetupDeps): Promise<Outcome> {
  const held = glossaryCount(locale)
  if (held !== undefined && held > 0) return { state: 'done', detail: `${held.toLocaleString('en-US')} terms held` }
  try {
    const result = await deps.syncGlossary({ locale })
    // An empty glossary is a sync that worked and still leaves review unable
    // to start, so it counts as missing rather than done.
    if (result.entries === 0) return { state: 'missing', detail: `translate.wordpress.org has no glossary terms for ${locale}` }
    return { state: 'done', detail: `${result.entries.toLocaleString('en-US')} terms synced` }
  } catch (e) {
    return { state: 'missing', detail: message(e), fix: `polyglots glossary sync --locale ${locale}` }
  }
}
