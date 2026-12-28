import { secretForEngine } from '../../cli/args.js'
import type { PolyglotsConfig, Secrets } from '../../types.js'
import type { DraftEngineId, DraftEngines, LocalModelInfo } from '../api-types.js'
import { ApiError, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'
import { localModelOf } from './local-model.js'

// Which engine writes the drafts, for the two kinds of run that translate.

export const DRAFT_ENGINES: readonly DraftEngineId[] = ['deepl', 'openai', 'local', 'none']
const NAMES = { deepl: 'DeepL', openai: 'OpenAI', local: 'The local model', none: 'The memory' } satisfies Record<DraftEngineId, string>

function secretsOf(services: Services): Secrets {
  try {
    return services.loadSecrets()
  } catch {
    // Its own words have the path of the file (N-35).
    throw new ApiError(409, 'The file with your API keys cannot be read.')
  }
}

const LOCAL_REFUSALS = {
  none: 'No local model is chosen. Choose another service for machine translation.',
  missing: 'The program for local models does not have the model. Add it there, or choose another service for machine translation.',
} satisfies Partial<Record<LocalModelInfo['state'], string>>

/** What an engine still needs, in the way the command line asks for it before it starts. Nothing for one that is not offered. */
async function engineOf(id: DraftEngineId, services: Services, config: PolyglotsConfig, secrets: Secrets): Promise<DraftEngines['engines'][number] | undefined> {
  const secret = secretForEngine(id)
  if (secret !== undefined) return { id, ...(secrets[secret]?.trim() ? {} : { needs: 'key' as const }) }
  if (id !== 'local') return { id }
  const { state, model, isOffered } = await localModelOf(services, config)
  if (!isOffered.engine) return undefined
  return { id, ...(model === undefined ? {} : { model }), ...(state === 'installed' ? {} : { needs: state === 'unreachable' ? ('program' as const) : ('model' as const) }) }
}

/**
 * The engine a request names, checked, as the flag for it. None when it was
 * left out: the run then reads the settings. Refuses one that is not set up,
 * the one of the settings included, or the run would start only to say so.
 */
export async function engineFlag(value: unknown, services: Services): Promise<string[]> {
  const config = readConfig(services)
  const id = (value ?? config.defaultDraftEngine) as DraftEngineId
  if (!DRAFT_ENGINES.includes(id)) throw new ApiError(400, 'There is no such service for machine translation.')
  if (id === 'local') {
    const { state } = await localModelOf(services, config)
    // Not one whose program is silent. The memory and the drafts of before can
    // be all that the run needs, and a slow answer looks the same from here.
    // The page has said it beside the choice, and the run says it when it
    // needs the model in vain.
    if (state === 'none' || state === 'missing') throw new ApiError(409, LOCAL_REFUSALS[state])
  } else if ((await engineOf(id, services, config, id === 'none' ? {} : secretsOf(services)))?.needs === 'key') throw new ApiError(409, `${NAMES[id]} needs an API key. Add it in the settings, or choose another service for machine translation.`)
  return value === undefined ? [] : ['--draft-engine', id]
}

export const draftEngineRoutes: Route[] = [
  {
    method: 'GET',
    path: '/api/draft-engines',
    handler: async ({ services }): Promise<DraftEngines> => {
      const config = readConfig(services)
      const secrets = secretsOf(services)
      return { chosen: config.defaultDraftEngine, engines: (await Promise.all(DRAFT_ENGINES.map((id) => engineOf(id, services, config, secrets)))).filter((engine) => engine !== undefined) }
    },
  },
]
