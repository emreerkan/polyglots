import type { AgentStatus } from '../../agent/discover.js'
import { isReviewProvider } from '../../agent/providers.js'
import { aiChoices, needsConnecting } from '../../tui/agent-rows.js'
import type { ReviewProvider } from '../../types.js'
import type { ReviewersAnswer, ReviewerState } from '../api-types.js'
import { ApiError } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'
import { modelPatch } from './agent-models.js'
import { localModelOf } from './local-model.js'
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
  // Somebody may have signed in with another account, which has other models.
  services.agentModels.forget()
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
  // Before the search, which takes seconds and starts programs.
  const config = readConfig(services)
  const [agents, model] = await Promise.all([agentsOf(services), localModelOf(services, config)])
  // The terminal app offers a local model for any server that answers, and
  // helps to choose one of its models. Here nobody can, so it has to be the
  // one that a run would ask.
  const local = model.isOffered.reviewer ? [{ id: 'local' as const, state: model.state === 'installed' ? ('ready' as const) : ('broken' as const) }] : []
  return {
    chosen: config.reviewProvider,
    choices: aiChoices(agents, [], (agent) => needsConnecting(agent, services.antigravityPlan)).flatMap(({ id, ready, agent }) => {
      const choice = { id, state: ready || agent === undefined ? ('ready' as const) : stateOf(agent) }
      return id === 'none' ? [...local, choice] : [choice]
    }),
  }
}

export async function checkReviewers(services: Services): Promise<ReviewersAnswer> {
  await lookAgain(services)
  services.changes.tell('setup')
  return reviewersOf(services)
}

/** Makes one that is ready the reviewer, with a model of its list where one is named. */
export async function chooseReviewer(services: Services, wanted: unknown, model?: unknown): Promise<void> {
  const found = (await reviewersOf(services)).choices.find(({ id }) => id === wanted)
  if (found === undefined) throw new ApiError(400, 'There is no such AI on this computer.')
  if (found.state !== 'ready') throw new ApiError(409, 'This AI is not ready yet. Set it up first.')
  if (model !== undefined && !isReviewProvider(found.id)) throw new ApiError(400, 'This AI has no models to choose from.')
  const own = model !== undefined && isReviewProvider(found.id) ? await modelPatch(services, readConfig(services), found.id, model) : {}
  services.saveConfig({ ...own, reviewProvider: found.id })
}

/**
 * What an AI's own program has said, without what could sign somebody in: an
 * address, a code to type, or anything that looks like a token.
 */
const withoutCodes = (detail: string): string =>
  shortened(detail)
    .replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, '[address]')
    .replace(/\b[A-Z0-9]{3,}-[A-Z0-9]{3,}\b/g, '[code]')
    .replace(/\b\d{3}[ -]\d{3,4}\b|\b\d{6,}\b/g, '[code]')
    .replace(/\S{10,}/g, (word) => (/\d/.test(word) && /[a-z]/i.test(word) ? '[code]' : word))

const LONGEST_DETAIL = 300

/** Before anything looks for codes in it, which takes long in a long text. Without the word that was cut, or a piece of a code would pass for none. */
const shortened = (detail: string): string =>
  detail.length <= LONGEST_DETAIL ? detail : detail.slice(0, LONGEST_DETAIL).replace(/\s\S*$/, '')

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
  // What it comes to is saved there, and nobody is to sign in for nothing.
  readConfig(services)
  const isHere = (await agentsOf(services)).some((agent) => agent.provider === provider && agent.path !== undefined)
  if (!isHere && install !== true) throw new ApiError(409, 'This AI is not installed. Look again, and choose to install it.')
  const about = { reviewer: provider, installs: !isHere }
  startWork(services, 'reviewer', { ...about, stage: 'install' }, async (say, signal) => {
    const result = await services
      .connectAgent(provider, {
        signal,
        onUpdate: ({ stage, url }) => say({ ...about, stage, ...(url === undefined ? {} : { signInUrl: url }) }),
      })
      .catch((err: unknown) => ({ state: 'failed', stage: 'install', detail: err instanceof Error ? err.message : String(err) }) as const)
    // In every case, since a part of it can be done.
    const again = lookAgain(services).catch(() => undefined)
    // Connecting does not listen for a stop, and can end well after one.
    if (result.state === 'cancelled' || signal.aborted) {
      // Without a wait: the person has pressed stop, and it has stopped.
      void again.then(() => services.changes.tell('setup'))
      throw new SetupCancelled()
    }
    await again
    if (signal.aborted) throw new SetupCancelled()
    if (result.state === 'failed') {
      throw new SetupFailure('notFound' in result ? 'not-found' : result.stage, result.detail === undefined ? 'no reason was given' : withoutCodes(result.detail))
    }
    // Once more: that took minutes, and a save would quote what is in the file.
    readConfig(services)
    services.saveConfig({ reviewProvider: provider })
    onReady()
    return about
  })
}
