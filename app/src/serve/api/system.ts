import type { AgentStatus } from '../../agent/discover.js'
import { configuredLocale, DEFAULT_CONFIG } from '../../config.js'
import { RELEASES_URL } from '../../docs-links.js'
import { memoryState, setupStatus } from '../../tui/setup.js'
import { migrateTuiState } from '../../tui/state.js'
import { laterVersion, whatsNewFor } from '../../tui/whats-new.js'
import type { PolyglotsConfig } from '../../types.js'
import type { SystemInfo, WhatsNewAnswer } from '../api-types.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import type { Services } from '../services.js'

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

async function info({ services }: RequestContext): Promise<SystemInfo> {
  // A broken config or folder must not take the page away, which is where the
  // person can read what is wrong.
  let problem: string | undefined
  const orElse = <T, E>(ask: () => T, instead: E, words?: string): T | E => {
    try {
      return ask()
    } catch (err) {
      problem ??= words ?? (err instanceof Error ? err.message : String(err))
      return instead
    }
  }
  const config = orElse<PolyglotsConfig, PolyglotsConfig>(() => services.loadConfig(), DEFAULT_CONFIG)
  const workingFolder = orElse(() => services.workingFolder(), undefined)
  const locale = configuredLocale(config)
  const reviewer = config.reviewProvider
  // Nothing will run an agent then, so none is started to ask about it.
  const agents = reviewer === 'none' || reviewer === 'local' ? undefined : await agentsSoon(services)
  const glossary = locale === undefined ? undefined : services.glossaryCount(locale)
  const setup = setupStatus({
    config,
    secrets: orElse(() => services.loadSecrets(), {}, 'The file with your API keys cannot be read.'),
    state: migrateTuiState(services.loadTuiState(), locale),
    ...(agents === undefined ? {} : { agents }),
    localeConfigured: services.localeConfigured(),
    ...(glossary === undefined ? {} : { glossaryCount: glossary }),
    hasLocaleRules: locale !== undefined && services.hasLocaleRules(locale),
    // Whether there is a memory to fetch is a question for the network, which
    // the Setup screen asks. Here it stays unknown.
    memory: locale === undefined ? 'missing' : memoryState(services.memoryCount(locale), undefined),
  })
  return {
    version: services.version,
    reviewer,
    setup,
    ...(workingFolder === undefined ? {} : { workingFolder }),
    ...(locale === undefined ? {} : { locale }),
    ...(problem === undefined ? {} : { problem }),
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

export const routes: Route[] = [
  { method: 'GET', path: '/api/system/info', handler: info },
  { method: 'GET', path: '/api/system/whats-new', handler: whatsNew },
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
      if ((body as { pid?: unknown } | null | undefined)?.pid !== process.pid) {
        throw new ApiError(409, 'Another polyglots has started on this port since. Try again.')
      }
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
