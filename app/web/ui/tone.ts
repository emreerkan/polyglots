/**
 * What a colour means, the same everywhere:
 *
 * - neutral: nothing to do, nothing decided.
 * - accent: polyglots did something (repaired it), or simply tells something.
 * - success: good as it is (approved, finished).
 * - warn: a person has to look at it.
 * - danger: it failed, or something is lost by going on.
 *
 * Never the only sign of it: the words beside it say the same.
 */
export type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger'

export const toneClass = (tone: Tone): string => `ui-tone-${tone}`
