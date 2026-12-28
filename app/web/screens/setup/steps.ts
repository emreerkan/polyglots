import type { SetupAnswer, SetupStepName } from '../../../src/serve/api-types.js'

/** The steps in their order, by the word each has in the address, and what the server calls it. */
export const STEPS = [
  { id: 'locale', name: 'locale' },
  { id: 'ai', name: 'provider' },
  { id: 'drafts', name: 'keys' },
  { id: 'glossary', name: 'glossary' },
  { id: 'memory', name: 'memory' },
  { id: 'rules', name: 'rules' },
] as const satisfies ReadonlyArray<{ id: string; name: SetupStepName }>

// Replies are no step of the server's, which counts what a review works with, for
// the terminal app too. So nobody is led there who has finished without them.
export type StepId = (typeof STEPS)[number]['id'] | 'replies' | 'done'

export const ORDER: readonly StepId[] = [...STEPS.map(({ id }) => id), 'replies', 'done']

/** Whether a step has all that it can have. */
export function isStepDone({ setup, replies }: SetupAnswer, id: StepId): boolean {
  if (id === 'replies') return replies.user && replies.template
  const name = STEPS.find((one) => one.id === id)?.name
  return name !== undefined && setup.steps[name] === 'done'
}

/** Without these a review does not start. The others make it better. */
export const REQUIRED: readonly StepId[] = ['locale', 'ai', 'glossary']

export const pathOf = (step: StepId): string => `/setup/${step}`

/** The step after or before one. */
export const beside = (step: StepId, by: 1 | -1): StepId | undefined => ORDER[ORDER.indexOf(step) + by]

/**
 * Where /setup leads: to the first step that is left. Who has been at the end
 * once has seen what is optional, and is led only to what a review needs.
 *
 * An AI that is not known yet is being looked for, and passes for done. A
 * memory that is not known has not been asked for: its step does that.
 */
export function firstLeft({ setup }: SetupAnswer): StepId {
  const left = STEPS.filter(({ id, name }) => {
    const state = setup.steps[name]
    if (setup.finished === true && !REQUIRED.includes(id)) return false
    return state === 'missing' || (state === 'unknown' && id !== 'ai')
  })
  return left[0]?.id ?? 'done'
}
