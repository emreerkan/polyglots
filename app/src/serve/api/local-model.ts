import { resolveLocalTarget } from '../../draft/local-chat.js'
import type { PolyglotsConfig } from '../../types.js'
import type { LocalModelInfo } from '../api-types.js'
import type { Services } from '../services.js'

/**
 * The model of this computer, and where the page offers it. The one place that
 * decides, for the setup, the settings and the machine translation of a run.
 *
 * The config names a model from the start, so a name alone says nothing of a
 * program that runs it. It is offered where a run with it would work, which is
 * when that program answers and has the model, and where it is chosen already:
 * a choice that is not in its own list could not be seen or left.
 */
export async function localModelOf(services: Services, config: PolyglotsConfig): Promise<LocalModelInfo> {
  const { model } = config.localServerKind === 'openai-compatible' ? config.openaiCompatible : config.ollama
  // Without a name before resolveLocalTarget, which throws then, with a
  // command to type. And no message of the check: it names commands, and its
  // address can have a password in it.
  const found: Pick<LocalModelInfo, 'state' | 'model'> =
    model.trim() === '' ? { state: 'none' } : { state: (await services.checkLocalModel(resolveLocalTarget(config))).state, model }
  const works = found.state === 'installed'
  return { ...found, isOffered: { reviewer: works || config.reviewProvider === 'local', engine: works || config.defaultDraftEngine === 'local' } }
}
