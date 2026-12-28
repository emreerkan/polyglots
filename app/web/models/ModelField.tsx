import type { AgentModelsAnswer, SystemInfo } from '../../src/serve/api-types.js'
import { useApi, type Loaded } from '../lib/use-api.js'
import { Button, Callout, ComboBox, Select, type Option } from '../ui/index.js'
import { strings } from './strings.js'

/** The AIs with a model to choose. The model of a local one is chosen where it runs. */
export type Agent = Exclude<SystemInfo['reviewer'], 'local' | 'none'>
export const isAgent = (id: string | null | undefined): id is Agent => id === 'claude' || id === 'antigravity' || id === 'codex'

/** The path of a list, which is also what a button asks that cannot wait for useModels. */
export const modelsPath = (agent: Agent): string => `/api/settings/models/${agent}`

/** The models of an AI. It asks the agent itself, which can take some seconds: show the rest meanwhile. */
export const useModels = (agent: Agent | undefined): Loaded<AgentModelsAnswer> => useApi<AgentModelsAnswer>(agent && modelsPath(agent), { on: ['settings', 'setup'] })

// What a list item cannot have for an id is the empty text that means this.
const OWN = 'as-it-is'
// By the agent and not by the number: another field in its place, once the list
// is there, would take the focus from whoever is in it.
const HAS_MANY: readonly Agent[] = ['antigravity']

export interface ModelFieldProps {
  agent: Agent
  /** From useModels. */
  from: Loaded<AgentModelsAnswer>
  /** An id, or '' for the agent's own. */
  value: string
  onChange: (id: string) => void
  error?: string | undefined
}

/**
 * Which model an AI reviews with. What is chosen is there at once, and the rest
 * when the agent has answered. With no answer that and the agent's own can
 * still be chosen, and it says why there is no more.
 */
export function ModelField({ agent, from: { data, error: failure, reload }, value, onChange, error }: ModelFieldProps) {
  const options: Option[] = [{ id: OWN, label: strings.own, ...(data?.own === undefined ? {} : { description: strings.ownIs(data.own) }) }]
  const add = (model: AgentModelsAnswer['models'][number], description = model.description): void => {
    if (!options.some(({ id }) => id === model.id)) options.push({ id: model.id, label: model.name, ...(description === undefined ? {} : { description }) })
  }
  const recommended = data?.models.find(({ id }) => id === data.recommended)
  // Before the others, which are more than a list shows at once.
  if (recommended) add(recommended, strings.recommended)
  if (value !== '' && !data?.models.some(({ id }) => id === value)) {
    add(data?.chosen?.id === value ? data.chosen : { id: value, name: value }, data !== undefined && data.models.length > 0 ? strings.gone : undefined)
  }
  data?.models.forEach((model) => add(model))

  const Field = HAS_MANY.includes(agent) ? ComboBox : Select
  const isLooking = data === undefined && failure === undefined
  const missing = data === undefined ? 'no-answer' : data.missing
  return (
    <>
      <Field
        label={strings.model}
        description={isLooking ? strings.looking : value !== '' && value === data?.recommended ? `${strings.recommended}. ${strings.what[agent]}` : strings.what[agent]}
        options={options}
        value={value === '' ? OWN : value}
        onChange={(id) => onChange(id === OWN ? '' : id)}
        error={error}
      />
      {!isLooking && missing !== undefined && (
        <Callout tone="warn" action={<Button onPress={reload}>{strings.lookAgain}</Button>}>{strings.missing[missing](strings.names[agent])}</Callout>
      )}
    </>
  )
}
