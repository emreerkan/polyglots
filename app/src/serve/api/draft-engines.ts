import { secretForEngine } from '../../cli/args.js'
import { resolveLocalTarget } from '../../draft/local-chat.js'
import type { PolyglotsConfig, Secrets } from '../../types.js'
import type { DraftEngineId, DraftEngines } from '../api-types.js'
import { ApiError, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'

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

/** What an engine still needs, in the way the command line asks for it before it starts. */
function engineOf(id: DraftEngineId, config: PolyglotsConfig, secrets: Secrets): DraftEngines['engines'][number] {
  const secret = secretForEngine(id)
  if (secret !== undefined) return { id, ...(secrets[secret]?.trim() ? {} : { needs: 'key' as const }) }
  if (id !== 'local') return { id }
  try {
    return { id, model: resolveLocalTarget(config).model }
  } catch {
    return { id, needs: 'model' }
  }
}

/**
 * The engine a request names, checked, as the flag for it. None when it was
 * left out: the run then reads the settings. Refuses one that is not set up,
 * the one of the settings included, or the run would start only to say so.
 */
export function engineFlag(value: unknown, services: Services): string[] {
  const config = readConfig(services)
  const id = (value ?? config.defaultDraftEngine) as DraftEngineId
  if (!DRAFT_ENGINES.includes(id)) throw new ApiError(400, 'There is no such service for machine translation.')
  const { needs } = engineOf(id, config, id === 'deepl' || id === 'openai' ? secretsOf(services) : {})
  if (needs === 'key') throw new ApiError(409, `${NAMES[id]} needs an API key. Add it in the settings, or choose another service for machine translation.`)
  if (needs === 'model') throw new ApiError(409, 'No local model is chosen. Choose one in the settings, or another service for machine translation.')
  return value === undefined ? [] : ['--draft-engine', id]
}

export const draftEngineRoutes: Route[] = [
  {
    method: 'GET',
    path: '/api/draft-engines',
    handler: ({ services }): DraftEngines => {
      const config = readConfig(services)
      const secrets = secretsOf(services)
      return { chosen: config.defaultDraftEngine, engines: DRAFT_ENGINES.map((id) => engineOf(id, config, secrets)) }
    },
  },
]
