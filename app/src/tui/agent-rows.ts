import { antigravityFixSteps, type AntigravityPlan } from '../agent/antigravity-setup.js'
import type { AgentStatus } from '../agent/discover.js'
import { ACCOUNTS } from '../agent/install-hints.js'
import type { ModelServer } from '../draft/discover.js'
import type { ReviewChoice } from '../types.js'
import { REVIEW_PROVIDERS } from './providers.js'

// The AIs as the wizard and Check AI agents list them: by the account a
// person has, with one sentence on what is left. The words discovery uses,
// "agy not on PATH" and "missing permission rules", are true and of no use to
// someone who has never seen a PATH, and they read as something broken.
// doctor keeps them, for whoever needs the detail.

export interface AiChoice {
  id: ReviewChoice
  label: string
  cost: string
  // Set for an agent; undefined for the local model and for no AI.
  agent?: AgentStatus
  // Nothing left to do before it can review.
  ready: boolean
}

/** Whether antigravity still has something to connect, which discovery alone does not say: tools registered for one locale read as set up. */
export function needsConnecting(agent: AgentStatus, plan: () => AntigravityPlan): boolean {
  if (agent.provider !== 'antigravity' || agent.path === undefined) return false
  try {
    return antigravityFixSteps(plan()).length > 0
  } catch {
    return false
  }
}

function rank(choice: AiChoice): number {
  return choice.ready ? 0 : choice.agent?.path !== undefined ? 1 : 2
}

/** The agents, the ready ones first, then the installed ones; within each, in the order the accounts are always named. */
export function agentChoices(agents: AgentStatus[], needs: (agent: AgentStatus) => boolean): AiChoice[] {
  return ACCOUNTS.flatMap(({ label, provider }): AiChoice[] => {
    const agent = agents.find((a) => a.provider === provider)
    if (agent === undefined) return []
    const ready = agent.usable && !needs(agent)
    return [{ id: provider, label, agent, ready, cost: ready ? `Ready. ${providerCost(provider)}` : whatIsLeft(agent) }]
  }).sort((a, b) => rank(a) - rank(b))
}

function whatIsLeft(agent: AgentStatus): string {
  if (agent.path === undefined) {
    return agent.binSource === 'default' ? 'Not installed. polyglots can install it.' : `Not found where ${agent.binSource} says it is.`
  }
  if (agent.version === undefined) return 'Installed, but it does not start.'
  if (agent.auth.state === 'signed-out') return 'Installed. You need to sign in.'
  return 'Installed. Needs a quick setup.'
}

const providerCost = (id: ReviewChoice): string => REVIEW_PROVIDERS.find((p) => p.id === id)?.cost ?? ''

/**
 * Every row of the wizard's AI step. Empty until discovery and the local
 * servers have both answered: shown earlier, No AI would be the only row, and
 * an impatient enter would turn a person with a working agent into a
 * rules-only one.
 */
export function aiChoices(
  agents: AgentStatus[] | undefined,
  servers: ModelServer[] | undefined,
  needs: (agent: AgentStatus) => boolean,
): AiChoice[] {
  if (agents === undefined || servers === undefined) return []
  const others = REVIEW_PROVIDERS.filter((p) => p.needs === 'nothing' || (p.needs === 'local-server' && servers.some((s) => s.state === 'up')))
  return [...agentChoices(agents, needs), ...others.map(({ id, label, cost }) => ({ id, label, cost, ready: true }))]
}
