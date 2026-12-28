import type { AgentStatus } from '../../agent/discover.js'
import { agentEngineLabel, agentModel, isReviewProvider } from '../../agent/providers.js'
import { configuredLocale, DEFAULT_CONFIG } from '../../config.js'
import { RELEASES_URL, SITE_URL } from '../../docs-links.js'
import { configFile } from '../../paths.js'
import { memoryState, setupStatus, tmListed } from '../../tui/setup.js'
import { migrateTuiState } from '../../tui/state.js'
import { laterVersion, whatsNewFor } from '../../tui/whats-new.js'
import type { Locale, PolyglotsConfig, Secrets } from '../../types.js'
import { isNewer } from '../../update/index.js'
import type { SetupInfo, SystemInfo, UpdateAnswer, VersionInfo, WhatsNewAnswer } from '../api-types.js'
import { textWithPath } from '../page-text.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'
import { comingFor, isMemoryUnfinished } from './setup-parts.js'
import { knownManifest } from './setup-published.js'

// How long an answer waits for the agents. Looking for them starts a program
// for each, which can take seconds, and the page needs the rest to draw itself.
const AGENTS_WAIT_MS = 200

/** The agents, or undefined while they are looked for. They are asked about once for each process, so the next answer has them. */
async function agentsSoon(services: Services): Promise<AgentStatus[] | undefined> {
  let late = false
  // One that fails is left unknown, as in the terminal app, and nobody is
  // told: the page would ask again, and it would fail again.
  const found = services.discoverAgents().then(
    (agents) => {
      if (late) services.changes.tell('setup')
      return agents
    },
    () => undefined,
  )
  let timer: NodeJS.Timeout | undefined
  const waited = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      late = true
      resolve(undefined)
    }, AGENTS_WAIT_MS)
  })
  return Promise.race([found, waited]).finally(() => clearTimeout(timer))
}

export interface SetupReading {
  config: PolyglotsConfig
  secrets: Secrets
  locale?: Locale
  // Undefined without a locale, and when polyglots.db cannot be read.
  glossary?: number
  memory?: number
  hasRules: boolean
  setup: SetupInfo
  // What cannot be read, in words to show.
  problem?: string
  // It is the config that cannot be.
  hasBrokenSettings?: true
}

/** What went wrong, with the path of the settings where that is what to look at. */
const wordsOf = (err: unknown): string => textWithPath(configFile())(err instanceof Error ? err.message : String(err))

/** Runs what can throw, and keeps the first reason in words to show. */
function reader() {
  let problem: string | undefined
  return {
    problem: () => problem,
    orElse<T, E>(ask: () => T, instead: E, words?: string): T | E {
      try {
        return ask()
      } catch (err) {
        problem ??= words ?? wordsOf(err)
        return instead
      }
    },
  }
}

/**
 * What is set up. The one place that says so, for the sidebar, Home and the
 * setup itself, so that they never disagree. It never throws.
 */
export async function readSetup(services: Services): Promise<SetupReading> {
  // A broken config must not take the page away, which is where the person can
  // read what is wrong.
  const { orElse, problem } = reader()
  const config = orElse<PolyglotsConfig, PolyglotsConfig>(() => readConfig(services), DEFAULT_CONFIG)
  // It is asked first, so nothing else can have failed yet.
  const hasBrokenSettings = problem() !== undefined
  const secrets = orElse<Secrets, Secrets>(() => services.loadSecrets(), {}, 'The file with your API keys cannot be read.')
  const locale = configuredLocale(config)
  const reviewer = config.reviewProvider
  // Nothing will run an agent then, so none is started to ask about it.
  const agents = reviewer === 'none' || reviewer === 'local' ? undefined : await agentsSoon(services)
  const glossary = locale === undefined ? undefined : services.glossaryCount(locale)
  const memory = locale === undefined ? undefined : services.memoryCount(locale)
  const hasRules = locale !== undefined && services.hasLocaleRules(locale)
  const state = migrateTuiState(services.loadTuiState(), locale)
  // Whether there is a memory to fetch is a question for the network, which
  // the Setup screen asks. Until it has, it stays unknown.
  const manifest = knownManifest(services)
  const status = setupStatus({
    config,
    secrets,
    state,
    ...(agents === undefined ? {} : { agents }),
    localeConfigured: services.localeConfigured(),
    ...(glossary === undefined ? {} : { glossaryCount: glossary }),
    hasLocaleRules: hasRules,
    memory: locale === undefined ? 'missing' : memoryState(isMemoryUnfinished(services, locale) ? 0 : memory, manifest === undefined ? undefined : tmListed(manifest, locale)),
  })
  const coming = locale === undefined ? [] : comingFor(services, locale).filter((part) => status.steps[part] !== 'done')
  const why = problem()
  return {
    config,
    secrets,
    hasRules,
    setup: { ...status, ...(state.wizard.dismissed ? { finished: true } : {}), ...(coming.length === 0 ? {} : { coming }) },
    ...(locale === undefined ? {} : { locale }),
    ...(glossary === undefined ? {} : { glossary }),
    ...(memory === undefined ? {} : { memory }),
    ...(why === undefined ? {} : { problem: why }),
    ...(hasBrokenSettings ? { hasBrokenSettings } : {}),
  }
}

async function info({ services }: RequestContext): Promise<SystemInfo> {
  const { config, locale, setup, problem, hasBrokenSettings } = await readSetup(services)
  const folder = reader()
  const workingFolder = folder.orElse(() => services.workingFolder(), undefined)
  const why = problem ?? folder.problem()
  const model = isReviewProvider(config.reviewProvider) ? agentEngineLabel(config.reviewProvider, agentModel(config.reviewProvider, config)) : undefined
  return {
    version: services.version,
    reviewer: config.reviewProvider,
    ...(model === undefined ? {} : { model }),
    ...(config.reviewProvider === 'antigravity' && model === undefined && config.antigravity === undefined ? { isSlow: true as const } : {}),
    setup,
    ...(workingFolder === undefined ? {} : { workingFolder }),
    ...(locale === undefined ? {} : { locale }),
    ...(why === undefined ? {} : { problem: why }),
    ...(hasBrokenSettings === undefined ? {} : { hasBrokenSettings }),
  }
}

const VERSION_LIKE = /^\d{1,9}\.\d{1,9}\.\d{1,9}(-[0-9A-Za-z.-]{1,40})?$/

/** What is new since the version that the browser has shown the lines of. */
function whatsNew({ query, services }: RequestContext): WhatsNewAnswer {
  const given = query.get('seen') ?? ''
  // A browser that remembers nothing is asked for by what the terminal app has
  // shown. It keeps the running version for a person who is new here, so that
  // one is told of nothing. Anything that is no version counts as nothing
  // too: a refusal would silence the notice in that browser for good.
  const seen = VERSION_LIKE.test(given) ? given : services.loadTuiState().whatsNew.seen
  return {
    news: whatsNewFor(seen, services.version).map(({ version, items }) => ({ version, items: [...items] })),
    seen: laterVersion(seen, services.version),
    releases: `https://${RELEASES_URL}`,
  }
}

// A newer version that was refused the port here, for as long as this server
// lives. It starts nothing by itself: a server that made way under an open
// page would have it sign in again, with a tab that nobody asked for.
const waiting = new WeakMap<Services, string>()

function setWaiting(services: Services, version: unknown): void {
  if (typeof version !== 'string' || !isNewer(version, services.version)) return
  waiting.set(services, version)
  services.changes.tell('setup')
}

function versions({ services, runningJobs }: RequestContext): VersionInfo {
  const version = waiting.get(services)
  if (version === undefined) return { version: services.version }
  const waitsFor = runningJobs() > 0 ? 'runs' : services.busy.count() > 0 ? 'work' : undefined
  return { version: services.version, installed: { version, ...(waitsFor === undefined ? {} : { waitsFor }) } }
}

async function update({ services }: RequestContext): Promise<UpdateAnswer> {
  const latest = await services.newerVersion()
  return { ...(latest === undefined || latest === waiting.get(services) ? {} : { latest }), page: `${SITE_URL}docs/install/#update` }
}

export const routes: Route[] = [
  { method: 'GET', path: '/api/system/info', handler: info },
  { method: 'GET', path: '/api/system/whats-new', handler: whatsNew },
  { method: 'GET', path: '/api/system/version', handler: versions },
  { method: 'GET', path: '/api/system/update', handler: update },
  {
    // For `polyglots serve --stop` and for a newer version that takes over.
    // Not for the page, whose session a stop would end.
    method: 'POST',
    path: '/api/system/stop',
    local: true,
    handler: ({ body, runningJobs, services, stopServer }) => {
      // The caller looked first, and says which process it saw. That one can
      // have ended since and another have taken the port, perhaps the very
      // version the caller wants to make room for.
      const { pid, version } = (body ?? {}) as { pid?: unknown; version?: unknown }
      if (pid !== process.pid) {
        throw new ApiError(409, 'Another polyglots has started on this port since. Try again.')
      }
      // Sent by a version that wants the place, and by no other.
      if (runningJobs() > 0 || services.busy.count() > 0) setWaiting(services, version)
      // A run outlives the server, but nobody would see it end.
      if (runningJobs() > 0) throw new ApiError(409, 'The web interface has a run going. Stop the run or wait for it to end.')
      // This would not outlive it.
      if (services.busy.count() > 0) throw new ApiError(409, 'The web interface is doing something that a stop would cut off. Wait for it to end, and try again.')
      // The server still answers until this one has gone out, and a run that
      // a page started in that time would be one nobody was asked about.
      services.jobs.closing()
      stopServer()
      return { stopping: true }
    },
  },
]
