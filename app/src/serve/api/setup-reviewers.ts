import type { AgentStatus } from '../../agent/discover.js'
import { aiChoices, needsConnecting } from '../../tui/agent-rows.js'
import type { ReviewProvider } from '../../types.js'
import type { ReviewersAnswer, ReviewerState } from '../api-types.js'
import { ApiError } from '../router.js'
import type { Services } from '../services.js'
import { SetupCancelled, SetupFailure, startWork } from './setup-works.js'

// Which AIs this computer has, and how one is made ready. The order and what
// "ready" means are the terminal app's (src/tui/agent-rows.ts). Its sentences
// are not used: the page has words of its own for each state.

// What the last look with the agents' own answers found. The quick look, which
// everything else uses, reads the sign-in of Antigravity from a file that
// outlives a sign-out.
const looked = new WeakMap<Services, AgentStatus[]>()

/** Looks again, for this screen and for everybody who asks discoverAgents after it. */
async function lookAgain(services: Services): Promise<void> {
  const [, sure] = await Promise.all([services.discoverAgents({ refresh: true }), services.discoverAgents({ refresh: true, account: true })])
  looked.set(services, sure)
}

const agentsOf = async (services: Services): Promise<AgentStatus[]> => looked.get(services) ?? services.discoverAgents()

function stateOf(agent: AgentStatus): ReviewerState {
  if (agent.path === undefined) return agent.binSource === 'default' ? 'not-installed' : 'not-found'
  if (agent.version === undefined) return 'broken'
  return agent.auth.state === 'signed-out' ? 'signed-out' : 'not-connected'
}

export async function reviewersOf(services: Services): Promise<ReviewersAnswer> {
  const [agents, servers] = await Promise.all([agentsOf(services), services.discoverModels().catch(() => [])])
  return {
    chosen: services.loadConfig().reviewProvider,
    choices: aiChoices(agents, servers, (agent) => needsConnecting(agent, services.antigravityPlan)).map(({ id, ready, agent }) => ({
      id,
      state: ready || agent === undefined ? 'ready' : stateOf(agent),
    })),
  }
}

export async function checkReviewers(services: Services): Promise<ReviewersAnswer> {
  await lookAgain(services)
  services.changes.tell('setup')
  return reviewersOf(services)
}

/** Makes one that is ready the reviewer. */
export async function chooseReviewer(services: Services, wanted: unknown): Promise<void> {
  const found = (await reviewersOf(services)).choices.find(({ id }) => id === wanted)
  if (found === undefined) throw new ApiError(400, 'There is no such AI on this computer.')
  if (found.state !== 'ready') throw new ApiError(409, 'This AI is not ready yet. Set it up first.')
  services.saveConfig({ reviewProvider: found.id })
}

// The one that is being set up, to end it.
const attempts = new WeakMap<Services, AbortController>()

const AGENTS: readonly ReviewProvider[] = ['claude', 'antigravity', 'codex']

/**
 * Installs an AI, opens its sign-in and connects it, whichever of these is
 * left, and chooses it. `onReady` is called before anybody is told.
 *
 * It installs nothing that the person has not said yes to. That is asked of
 * the page and not only by it: the page can be older than what it shows.
 */
export async function connectReviewer(services: Services, { reviewer, install }: { reviewer?: unknown; install?: unknown }, onReady: () => void): Promise<void> {
  const provider = AGENTS.find((one) => one === reviewer)
  if (provider === undefined) throw new ApiError(400, 'There is no such AI.')
  const isHere = (await agentsOf(services)).some((agent) => agent.provider === provider && agent.path !== undefined)
  if (!isHere && install !== true) throw new ApiError(409, 'This AI is not installed. Look again, and choose to install it.')
  const about = { reviewer: provider, installs: !isHere }
  const attempt = new AbortController()
  startWork(services, 'reviewer', { ...about, stage: 'install' }, async (say) => {
    attempts.set(services, attempt)
    const result = await services
      .connectAgent(provider, {
        signal: attempt.signal,
        onUpdate: ({ stage, url }) => say({ ...about, stage, ...(url === undefined ? {} : { signInUrl: url }) }),
      })
      .catch(() => ({ state: 'failed', stage: 'install' }) as const)
    // In every case, since a part of it can be done.
    const again = lookAgain(services).catch(() => undefined)
    if (result.state === 'cancelled') {
      // Without a wait: the person has pressed stop, and it has stopped.
      void again.then(() => services.changes.tell('setup'))
      throw new SetupCancelled()
    }
    await again
    if (result.state === 'failed') throw new SetupFailure('notFound' in result ? 'not-found' : result.stage)
    services.saveConfig({ reviewProvider: provider })
    onReady()
    return about
  })
}

export const cancelReviewer = (services: Services): void => attempts.get(services)?.abort()
