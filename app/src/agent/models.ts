import type { ReviewProvider } from '../types.js'
import { findOnPath } from '../spawn-plan.js'
import { agyModels, codexSignIn } from './agy-check.js'
import { defaultExec } from './discover.js'
import { isModelId, type NamedModel } from './model-names.js'
import { resolveAgentBin, type ProbeExec } from './providers.js'
import { childEnv } from './run.js'

// Which models each agent has, for a person to choose one of. Never with a
// prompt: each list is one that costs nothing.

export interface ListedModel extends NamedModel {
  /** What the agent says of it. */
  description?: string
}

export interface AgentModelList {
  models: ListedModel[]
  // Why there are none. no-answer: the agent is not there, took too long, or
  // said something that has no model in it.
  missing?: 'signed-out' | 'no-answer'
}

// The CLI has no list to ask for. These are the aliases that its --model
// documents, without the ones that are another of them (best, default) or that
// change what a coding session does (opusplan). An alias and not a full name,
// since a name written down here would be last year's before long.
const CLAUDE_MODELS: readonly ListedModel[] = [
  { id: 'fable', name: 'Fable' },
  { id: 'opus', name: 'Opus' },
  { id: 'sonnet', name: 'Sonnet' },
  { id: 'haiku', name: 'Haiku' },
]

/**
 * `codex debug models`: the catalogue as JSON, some 260 KB of it, with every
 * model's own instructions. Only what codex offers in its own menu is taken: the
 * others are marked as hidden, for work of its own or kept for who has them
 * already. The command stands under `debug` and can change in any release, so
 * whatever is not as expected gives no model. That one is in the list does not
 * say that the person's plan has it; the check in front of a run finds that out.
 */
export function parseCodexModels(text: string): ListedModel[] {
  let models: unknown
  try {
    models = (JSON.parse(text) as { models?: unknown } | null)?.models
  } catch {
    return []
  }
  if (!Array.isArray(models)) return []
  return models.flatMap((one: { slug?: unknown; display_name?: unknown; description?: unknown; visibility?: unknown } | null) => {
    if (one === null || typeof one.slug !== 'string' || !isModelId(one.slug) || one.visibility !== 'list') return []
    return [{
      id: one.slug,
      name: typeof one.display_name === 'string' && one.display_name !== '' ? one.display_name : one.slug,
      ...(typeof one.description === 'string' && one.description !== '' ? { description: one.description } : {}),
    }]
  })
}

// By what is in the id and never by a whole one: the numbers move every few
// months. The first pattern that finds a model decides. Antigravity's low
// Hydrogen took a third of a second for each string in 60 real reviews, where
// its default takes minutes for a batch; Flash was the one before it. None for
// Claude and codex: neither list says how a model reviews, and nobody has
// measured it, so a word like "recommended" would be a guess there. A pattern
// that finds nothing any more costs the label, and the agent's default stays.
const RECOMMENDED: Partial<Record<ReviewProvider, readonly RegExp[]>> = {
  antigravity: [/^gemini-(?:.+-)?hydrogen-(?:.+-)?low$/, /^gemini-(?:.+-)?flash-(?:.+-)?low$/],
}

export function recommendedModel(provider: ReviewProvider, models: readonly NamedModel[]): string | undefined {
  for (const pattern of RECOMMENDED[provider] ?? []) {
    const found = models.find(({ id }) => pattern.test(id))
    if (found) return found.id
  }
  return undefined
}

export const MODELS_TTL_MS = 60 * 60_000
const TIMEOUT_MS = 15_000

export interface AgentModels {
  /** What an agent has, asked at most once an hour. Never rejects. */
  list(provider: ReviewProvider): Promise<AgentModelList>
  /** For when an agent was installed or signed in: another account has other models. */
  forget(): void
}

/**
 * The lists, kept in memory. One that could not be had is not kept, so it is
 * asked for the next time somebody looks, and does not take the place of one
 * that was: an agent that is signed out for a moment still has its models.
 */
export function createAgentModels({ exec = defaultExec, now = Date.now, env = process.env }: { exec?: ProbeExec; now?: () => number; env?: NodeJS.ProcessEnv } = {}): AgentModels {
  let held = new Map<ReviewProvider, { at: number; list: AgentModelList }>()
  let asking = new Map<ReviewProvider, Promise<AgentModelList>>()

  async function ask(provider: ReviewProvider): Promise<AgentModelList> {
    const { bin } = resolveAgentBin(provider, env)
    const path = findOnPath(bin, env) ?? bin
    if (provider === 'antigravity') {
      const { signIn, models } = await agyModels(exec, path, TIMEOUT_MS)
      return models.length > 0 ? { models } : { models, missing: signIn.state === 'signed-out' ? 'signed-out' : 'no-answer' }
    }
    // Asked first, since codex prints the list it was built with to anybody.
    // An answer that says neither is no reason to keep the list back.
    if ((await codexSignIn(exec, path, TIMEOUT_MS, env)).state === 'signed-out') return { models: [], missing: 'signed-out' }
    const { code, stdout } = await exec(path, ['debug', 'models'], { timeoutMs: TIMEOUT_MS, env: childEnv(env) })
    const models = code === 0 ? parseCodexModels(stdout) : []
    return models.length > 0 ? { models } : { models, missing: 'no-answer' }
  }

  return {
    async list(provider) {
      if (provider === 'claude') return { models: [...CLAUDE_MODELS] }
      const last = held.get(provider)
      if (last !== undefined && now() - last.at < MODELS_TTL_MS) return last.list
      // These two as they are now: forget() puts others in their place, and an
      // answer that was on its way then must not come into the new ones.
      const [mine, going] = [held, asking]
      let answer = going.get(provider)
      if (answer === undefined) {
        answer = ask(provider)
          .catch((): AgentModelList => ({ models: [], missing: 'no-answer' }))
          .then((list) => {
            if (list.missing === undefined) mine.set(provider, { at: now(), list })
            return list
          })
          .finally(() => going.delete(provider))
        going.set(provider, answer)
      }
      const list = await answer
      return list.missing === undefined ? list : (last?.list ?? list)
    },
    forget() {
      held = new Map()
      asking = new Map()
    },
  }
}
