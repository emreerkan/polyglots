import type { AgentModelsAnswer } from '../../src/serve/api-types.js'
import type { Agent } from './ModelField.js'

/**
 * The engine of a review as its first event has it, "claude:sonnet", by the
 * name that the reviewer has in the settings. One that is no such account, a
 * local model or the rules alone, says itself what it is.
 */
export function reviewerName(engine: string): string {
  const [, agent, model] = /^(claude|antigravity|codex)(?::(.+))?$/.exec(engine) ?? []
  if (agent === undefined) return engine
  const name = strings.names[agent as Agent]
  return model === undefined ? name : `${name}, ${model}`
}

/** The words about the model of the AI that reviews, for every screen that has one. */
export const strings = {
  // By the names that the reviewers have in the settings.
  names: { claude: 'Claude', antigravity: 'Google', codex: 'ChatGPT' } satisfies Record<Agent, string>,

  model: 'Model',
  what: {
    // The engine id has the name, since nothing says before a run which model
    // is behind it. So a name that moves on keeps the verdicts.
    claude: 'Each name stands for the newest model of its kind. When a newer one takes the name over, what was judged before is kept. “From the start” on the Review page judges it again.',
    antigravity: 'A model with a low effort takes a small part of the time that one with a high effort does.',
    codex: 'Your plan may not have all of these. A run finds that out before its first batch.',
  } satisfies Record<Agent, string>,
  own: 'The agent’s own default',
  ownIs: (model: string) => `Now ${model}, by its own settings`,
  recommended: 'Recommended for reviews',
  gone: 'Not offered any more',

  looking: 'Looking for the models',
  missing: {
    'signed-out': (agent: string) => `The list of models is missing, because you are not signed in to ${agent}.`,
    'no-answer': (agent: string) => `The list of models is missing, because ${agent} did not answer.`,
  } satisfies Record<NonNullable<AgentModelsAnswer['missing']>, (agent: string) => string>,
  lookAgain: 'Look again',

  judgedAgain: 'After a change of the model, the next review judges again what an earlier model has judged.',

  reviewsWith: (agent: string, model: string | undefined) => `${agent} reviews with ${model ?? 'its own default model'}.`,
  slow: 'That one is slow, and a batch can take many minutes.',
  change: 'Change the model',
}
