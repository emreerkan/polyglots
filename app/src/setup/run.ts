import { antigravityFixSteps, applyResultLines, type AntigravityApplyResult, type AntigravityPlan, type FixStep } from '../agent/antigravity-setup.js'
import { usableProviders, type AgentStatus } from '../agent/discover.js'
import type { SyncGlossaryResult } from '../commands/glossary-sync.js'
import { planRulesFetch, writeRulesFetch } from '../commands/rules-fetch.js'
import { formatBytes, planTmFetch, runTmFetch, type TmFetchPlan } from '../commands/tm-fetch.js'
import type { DataClient } from '../data/download.js'
import type { Manifest } from '../data/manifest.js'
import { glossaryCount, hasLocaleRules, memoryCount, rulesMaintained, tmListed } from '../tui/setup.js'
import { LOCALE_STEPS, localeWizard, recordStep, SETUP_STEPS, type SetupStep, type TuiState } from '../tui/state.js'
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
  // One command, kept for readers written before fixSteps. fixSteps, when
  // present, is the whole of it, filled in for this machine.
  fix?: string
  fixSteps?: FixStep[]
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
  /** Whether config.json names a reviewProvider itself, rather than leaving the default. */
  providerChosen: () => boolean
  discoverAgents: (opts: { refresh: true; account: true }) => Promise<AgentStatus[]>
  /** What antigravity still needs for this locale (src/agent/antigravity-setup.ts). */
  antigravityPlan: (locale: Locale) => AntigravityPlan
  syncGlossary: (opts: { locale: Locale }) => Promise<SyncGlossaryResult>
  dataClient: DataClient
  /** True to fetch, false when the person said no, undefined when nobody can be asked. */
  confirmMemory: (plan: TmFetchPlan) => Promise<boolean | undefined>
  /**
   * Whether to make antigravity's remaining changes now, as confirmMemory
   * answers: true to apply, false when the person said no, undefined when
   * nobody can be asked. Given the steps so the question can show them.
   */
  confirmAgentSetup: (steps: FixStep[]) => Promise<boolean | undefined>
  applyAntigravitySetup: (plan: AntigravityPlan) => Promise<AntigravityApplyResult>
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
    outcomes.locale = { state: 'done', detail: `${locale} (defaultLocale stays ${configured})` }
  }

  outcomes.provider = await providerStep(opts, deps)
  outcomes.keys = keysStep(deps)
  outcomes.glossary = await glossaryStep(locale, deps)

  // One manifest read for both steps, handed to the fetch planners through a
  // client that answers from it, so a slow or failing data host costs one
  // wait and one error rather than two. Started only when a step needs it:
  // a request nobody awaits still holds the process open until it times out,
  // which made a repeat run with everything held sit silent after its output.
  let pending: Promise<Manifest> | undefined
  const manifest = (): Promise<Manifest> => {
    if (pending === undefined) {
      pending = deps.dataClient.manifest()
      pending.catch(() => undefined)
    }
    return pending
  }
  const client: DataClient = { ...deps.dataClient, manifest }
  const state = deps.loadTuiState()
  outcomes.memory = await memoryStep(locale, client, manifest, state, deps)
  outcomes.rules = await rulesStep(locale, client, manifest)

  const steps = SETUP_STEPS.map((step) => ({ step, required: REQUIRED.includes(step), ...outcomes[step] }))
  record(locale, steps, state, deps)
  return {
    locale,
    ...(otherDefault === undefined ? {} : { defaultLocale: otherDefault }),
    ready: steps.every((s) => !s.required || s.state === 'done'),
    steps,
  }
}

// The reviewer step, with antigravity's remaining setup attached whenever the
// step is about antigravity: the agent chosen or picked, or, when none is
// usable, an agy that is installed but not set up. That last case is the
// person who installed agy from the docs and stopped there, and the filled-in
// command is what they were missing. A stale locale leaves the step done,
// since the tools still answer when the model names the locale, but its
// steps are printed all the same.
async function providerStep(opts: SetupOptions, deps: SetupDeps): Promise<Outcome> {
  const first = await chooseProvider(opts, deps)
  const { plan, steps } = agySteps(first, opts, deps)
  if (plan === undefined || steps.length === 0) return first.outcome
  // The plan applied is the one whose steps were shown, so a yes is never
  // taken as agreement to something read afterwards.
  // Without a yes the steps are printed and nothing is changed, the way it
  // was before polyglots could make the change itself: agy's files also
  // serve the person's own sessions, so a change to them is theirs to agree
  // to, and --yes, which is about downloads, does not agree to it.
  if ((await deps.confirmAgentSetup(steps)) !== true) return { ...first.outcome, fixSteps: steps }
  const result = await deps.applyAntigravitySetup(plan)
  for (const line of applyResultLines(result)) deps.progress(line)
  // Asked again rather than assumed: discovery decides whether antigravity
  // is usable, and the choice of reviewer may now land on it. Whatever did
  // not take is still in the plan, and its steps are printed.
  const again = await chooseProvider(opts, deps)
  const left = agySteps(again, opts, deps).steps
  return left.length === 0 ? again.outcome : { ...again.outcome, fixSteps: left }
}

function agySteps(choice: Choice, opts: SetupOptions, deps: SetupDeps): { plan?: AntigravityPlan; steps: FixStep[] } {
  // Registering tools with an agy that is not there fails, so an agy that is
  // not installed gets no steps here: installing it comes first.
  const installed = choice.agents.some((a) => a.provider === 'antigravity' && a.path !== undefined)
  if (choice.about !== 'antigravity' || !installed) return { steps: [] }
  const plan = deps.antigravityPlan(opts.locale)
  return { plan, steps: antigravityFixSteps(plan) }
}

interface Choice {
  outcome: Outcome
  // The agent the outcome is about, when it is about one.
  about?: ReviewProvider
  agents: AgentStatus[]
}

async function chooseProvider(opts: SetupOptions, deps: SetupDeps): Promise<Choice> {
  let agents: AgentStatus[] = []
  const settle = (outcome: Outcome, about?: ReviewProvider): Choice => ({ outcome, agents, ...(about === undefined ? {} : { about }) })
  const configured = deps.config().reviewProvider
  // Chosen on purpose, and nothing for discovery to find: doctor skips
  // discovery for none for the same reason, since it spawns every agent CLI.
  // A flag still wins, since it is the newer choice.
  if (opts.provider === undefined && configured === 'none') {
    return settle({ state: 'done', detail: 'none: reviews run the rules only; pass --provider <agent> to review with an agent' })
  }
  if (opts.provider === undefined && configured === 'local') {
    return settle({ state: 'done', detail: 'local model (experimental); pass --provider <agent> to review with an agent' })
  }
  agents = await deps.discoverAgents({ refresh: true, account: true })
  const usable = usableProviders(agents)
  const reasons = agents.filter((a) => !a.usable).map((a) => `${a.provider}: ${a.reason ?? 'not usable'}`)

  if (opts.provider !== undefined) {
    if (!usable.includes(opts.provider)) {
      const why = agents.find((a) => a.provider === opts.provider)?.reason ?? 'not usable'
      return settle({ state: 'missing', detail: `${opts.provider}: ${why}`, fix: 'polyglots doctor' }, opts.provider)
    }
    if (configured !== opts.provider) deps.saveConfig({ reviewProvider: opts.provider })
    return settle({ state: 'done', detail: opts.provider }, opts.provider)
  }
  if (usable.includes(configured as ReviewProvider)) return settle({ state: 'done', detail: configured }, configured as ReviewProvider)
  const first = usable[0]
  const status = agents.find((a) => a.provider === configured)
  // An agent the person chose and that is installed stays chosen even when its
  // probe fails: a slow cold start or a sign-in that lapsed is a reason to say
  // so, not to switch reviewers for good, and the AI page has agents run setup
  // at the start of every task, so one bad probe would otherwise decide it.
  // The default, or a chosen agent that is not installed at all, is replaced
  // by the first usable one, and the output names both so it is never silent.
  if (deps.providerChosen() && status?.path !== undefined) {
    const fix = first === undefined ? 'polyglots doctor' : `polyglots setup --provider ${first}`
    return settle({ state: 'missing', detail: `${configured}: ${status.reason ?? 'not usable'}`, fix }, status.provider)
  }
  if (first === undefined) {
    const agy = agents.find((a) => a.provider === 'antigravity' && a.path !== undefined)
    return settle({ state: 'missing', detail: `no usable agent (${reasons.join('; ')})`, fix: 'polyglots doctor' }, agy?.provider)
  }
  deps.saveConfig({ reviewProvider: first })
  return settle({ state: 'done', detail: `${first} (${configured} ${status?.reason ?? 'is not usable'}, so ${first} is used)` }, first)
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
    return { state: 'done', detail: `${result.entries.toLocaleString('en-US')} terms synced` }
  } catch (e) {
    return { state: 'missing', detail: message(e), fix: `polyglots glossary sync --locale ${locale}` }
  }
}

async function memoryStep(locale: Locale, client: DataClient, manifest: () => Promise<Manifest>, state: TuiState, deps: SetupDeps): Promise<Outcome> {
  const rows = memoryCount(locale)
  if (rows !== undefined && rows > 0) return { state: 'done', detail: `${rows.toLocaleString('en-US')} strings held` }
  // A no in an earlier run, here or in the app's wizard, stands: asking again
  // at every run would make the question the price of running setup at all.
  if (localeWizard(state, locale).skipped.includes('memory')) {
    return { state: 'skipped', detail: 'declined earlier', fix: `polyglots tm fetch ${locale}` }
  }
  let listed: boolean
  try {
    listed = tmListed(await manifest(), locale)
  } catch (e) {
    return { state: 'unknown', detail: `polyglots-data could not be read: ${message(e)}` }
  }
  if (!listed) return { state: 'done', detail: `polyglots-data has no memory for ${locale}` }
  const fix = `polyglots tm fetch ${locale} --yes`
  try {
    const plan = await planTmFetch(locale, client)
    for (const line of plan.summary) deps.progress(line)
    const answer = await deps.confirmMemory(plan)
    if (answer === false) return { state: 'skipped', detail: 'declined', fix: `polyglots tm fetch ${locale}` }
    if (answer === undefined) return { state: 'missing', detail: `${formatBytes(plan.entry.bytes)} to download; pass --yes to fetch it`, fix }
    const result = await runTmFetch(plan, client, {
      onProgress: (e) =>
        deps.progress(e.phase === 'downloading' ? `Downloading ${formatBytes(plan.entry.bytes)}` : `Imported ${e.done.toLocaleString('en-US')} of ${e.total.toLocaleString('en-US')}`),
    })
    return { state: 'done', detail: `${result.added.toLocaleString('en-US')} strings imported (${formatBytes(plan.entry.bytes)})` }
  } catch (e) {
    return { state: 'missing', detail: message(e), fix }
  }
}

async function rulesStep(locale: Locale, client: DataClient, manifest: () => Promise<Manifest>): Promise<Outcome> {
  // The person's own file, valid or not, is never replaced by setup: rules
  // fetch asks before it replaces one, and setup has nobody to ask.
  if (hasLocaleRules(locale)) return { state: 'done', detail: 'locale rules file in place' }
  let maintained: boolean
  try {
    maintained = rulesMaintained(await manifest(), locale)
  } catch (e) {
    return { state: 'unknown', detail: `polyglots-data could not be read: ${message(e)}` }
  }
  if (!maintained) return { state: 'missing', detail: `no maintained rules for ${locale}; the built-in checks still run` }
  try {
    const plan = await planRulesFetch(locale, client)
    // Anything but new means a file appeared since the check above; it is
    // kept, for the same reason.
    if (plan.state !== 'new') return { state: 'done', detail: 'locale rules file in place' }
    await writeRulesFetch(plan)
    return { state: 'done', detail: `wrote ${plan.path}` }
  } catch (e) {
    return { state: 'missing', detail: message(e), fix: `polyglots rules fetch ${locale}` }
  }
}

// What setup settled goes into tui.json as the wizard would record it, so the
// app does not reopen its wizard for work that is done. Written only when it
// changes, so a run that found everything in place leaves the file alone.
function record(locale: Locale, steps: SetupStepResult[], state: TuiState, deps: SetupDeps): void {
  // recordStep moves a step to the end of its list, so recording one already
  // in place would change only the order and still rewrite the file. Each is
  // recorded only when it is not already where it belongs.
  const has = (s: TuiState, kind: 'confirmed' | 'skipped', step: SetupStep) =>
    ((LOCALE_STEPS as readonly SetupStep[]).includes(step) ? localeWizard(s, locale) : s.wizard)[kind].includes(step)
  let next = state
  for (const s of steps) {
    const kind = s.state === 'done' ? 'confirmed' : s.state === 'skipped' && s.step === 'memory' ? 'skipped' : undefined
    if (kind !== undefined && !has(next, kind, s.step)) next = recordStep(next, locale, kind, s.step)
  }
  if (next !== state) deps.saveTuiState(next)
}
