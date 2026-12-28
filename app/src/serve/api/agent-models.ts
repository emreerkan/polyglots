import { homedir } from 'node:os'
import { isModelId } from '../../agent/model-names.js'
import { recommendedModel } from '../../agent/models.js'
import { codexSettings } from '../../agent/codex.js'
import { agentEngineLabel, configuredModel, isReviewProvider } from '../../agent/providers.js'
import { agentPatch, agentValue, coerceAgentValue } from '../../cli/config-values.js'
import type { PolyglotsConfig, ReviewProvider } from '../../types.js'
import type { AgentModelsAnswer } from '../api-types.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'
import { worksOf } from './setup-works.js'

// The models that a person can choose for the AI that reviews: for the
// settings, and for the setup where the AI itself is chosen.

/** What the agent is set to in its own settings, when that can be read. The name alone: the files have more in them. */
const ownModel = (provider: ReviewProvider): string | undefined =>
  (provider === 'codex' ? codexSettings(process.env, homedir()).model : configuredModel(provider)) || undefined

/**
 * The models by the names that polyglots has for them everywhere else. The list
 * of agy leaves the version out of a name that its own settings and every
 * verdict have it in, so "Gemini Hydrogen (Low)" would stand here for what the
 * next screen calls "Gemini 4 Hydrogen (Low)".
 */
const named = <M extends { id: string; name: string }>(provider: ReviewProvider, model: M): M => {
  const label = agentEngineLabel(provider, { model: model.id })
  return provider === 'antigravity' && label !== undefined && label !== model.id ? { ...model, name: label } : model
}

/**
 * Whether a model may be chosen for the person. Not where they have one, were
 * asked, or have reviewed with this AI. `{}` in the config is the answer of who
 * left it to the agent, as distinct from no key, where nobody has asked.
 *
 * A confirmed step counts as asked, for the terminal app has no such question
 * and who went through it there is no newcomer. But connecting an AI from the
 * page confirms the step too, a moment before the model is shown for the first
 * time, and that is the very person this is for.
 */
function mayChoose(services: Services, provider: ReviewProvider): boolean {
  if (readConfig(services)[provider] !== undefined || ownModel(provider) !== undefined) return false
  const { reviewer } = worksOf(services)
  const isJustConnected = reviewer?.state === 'done' && reviewer.reviewer === provider
  if (!isJustConnected && services.loadTuiState().wizard.confirmed.includes('provider')) return false
  return services.hasRunWith(provider) === false
}

async function models({ params, services }: RequestContext): Promise<AgentModelsAnswer> {
  const provider = params.reviewer ?? ''
  if (!isReviewProvider(provider)) throw new ApiError(404, 'There is no such AI.')
  const { models, missing } = await services.agentModels.list(provider)
  const recommended = recommendedModel(provider, models)
  const own = ownModel(provider)
  const chosen = agentValue(readConfig(services), `${provider}.model`)
  const all = models.map((model) => named(provider, model))
  return {
    models: all,
    ...(missing === undefined ? {} : { missing }),
    ...(recommended === undefined ? {} : { recommended }),
    ...(recommended !== undefined && mayChoose(services, provider) ? { preselect: recommended } : {}),
    ...(chosen === undefined ? {} : { chosen: all.find(({ id }) => id === chosen) ?? named(provider, { id: chosen, name: chosen }) }),
    ...(own === undefined ? {} : { own }),
  }
}

/**
 * The change of the config that has an AI use a model. The value goes on a
 * command line at every batch, so it is looked for among those that the server
 * was given by the agent, and never judged by how it looks. Nothing leaves the
 * model to the agent, and what is saved already may be saved again: its list
 * can be missing.
 */
export async function modelPatch(services: Services, config: PolyglotsConfig, provider: ReviewProvider, value: unknown): Promise<Partial<PolyglotsConfig>> {
  const key = `${provider}.model` as const
  const isKnown = async (): Promise<boolean> => value === agentValue(config, key) || (await services.agentModels.list(provider)).models.some(({ id }) => id === value)
  if (typeof value !== 'string' || (value !== '' && !(await isKnown()))) throw new ApiError(400, 'There is no such model. Choose one from the list.')
  // The saved one can be anything that a hand has written into the file.
  if (value !== '' && !isModelId(value)) throw new ApiError(400, 'The saved model cannot be used. Choose another one from the list.')
  return agentPatch(config, key, coerceAgentValue(key, value))
}

export const routes: Route[] = [{ method: 'GET', path: '/api/settings/models/:reviewer', handler: models }]
