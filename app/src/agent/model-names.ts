// The names and the ids of the agents' models. Nothing here starts a program:
// src/agent/models.ts asks the agents what they have.

export interface NamedModel {
  /** What --model takes. */
  id: string
  /** What the agent calls it. */
  name: string
}

/**
 * Whether a text can be the id of a model. It goes on a command line, so one
 * that would read as a flag, or that a shell acts on, is none, wherever it
 * came from. Wide enough for what Claude takes through a cloud provider, which
 * has colons and slashes in it, and for `sonnet[1m]`.
 */
export function isModelId(text: string): boolean {
  return text.length <= 200 && /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]*$/.test(text)
}

/**
 * `agy models`: an id, a tab and a name on each line. A line that is not that
 * is skipped rather than guessed at, so another format gives no model and
 * never a wrong one.
 */
export function parseAgyModels(text: string): NamedModel[] {
  const found = new Map<string, NamedModel>()
  for (const line of text.split(/\r?\n/)) {
    const [id, name, ...more] = line.split('\t').map((part) => part.trim())
    if (id === undefined || !name || more.length > 0 || !isModelId(id) || found.has(id)) continue
    found.set(id, { id, name })
  }
  return [...found.values()]
}

const EFFORTS: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh' }
const AGY_ID = /^((?:gemini|claude)(?:-(?:\d+(?:\.\d+)?|[a-z]+))+)-(low|medium|high|xhigh)$/

/**
 * The name under which an engine id records a model of antigravity.
 *
 * One model has three spellings: `gemini-4-hydrogen-low` is what --model takes,
 * "Gemini 4 Hydrogen (Low)" is what agy writes into its own settings, and
 * "Gemini Hydrogen (Low)" is what `agy models` prints beside the id. Verdicts
 * have always been recorded under the second, read from the settings by
 * configuredModel. Recording a chosen id as it stands would name the same
 * engine twice, and whoever picks in polyglots the model that agy uses already
 * would pay for every verdict again. So an id is written the way agy writes it.
 *
 * It is worked out from the id and not looked up in the list, because the list
 * has no version in the name of a Gemini model, and because a run must come to
 * the same key whether or not agy could be asked.
 *
 * An id of any other shape is recorded as it is. That can only cost: the same
 * model chosen in agy has a name then, and is judged anew once. What must never
 * be is two models under one name, which would serve the verdicts of one as
 * the other's, and so nothing is guessed: neither the case of an unknown
 * family nor an effort that was not seen.
 */
export function agyModelLabel(model: string): string {
  const [, words, effort] = AGY_ID.exec(model) ?? []
  if (words === undefined || effort === undefined) return model
  const name = words
    // 5-5 is the version 5.5.
    .replace(/(?<=-\d+)-(?=\d+(?:-|$))/g, '.')
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
  return `${name} (${EFFORTS[effort]!})`
}
