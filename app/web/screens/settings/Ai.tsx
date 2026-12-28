import type { DraftEngineId, KeyName, LocalModelInfo, SystemInfo } from '../../../src/serve/api-types.js'
import { useApi } from '../../lib/use-api.js'
import { isAgent, ModelField, useModels, type Agent } from '../../models/index.js'
import { Button, Callout, Panel, RadioGroup, Select } from '../../ui/index.js'
import { ApiKey } from './ApiKey.js'
import { SettingNumber } from './SettingNumber.js'
import { strings } from './strings.js'
import { useSetting, type SettingsProps } from './use-setting.js'

const REVIEWERS = ['claude', 'antigravity', 'codex', 'local', 'none'] as const
const ENGINES = ['deepl', 'openai', 'local', 'none'] as const
const KEY_OF: Partial<Record<DraftEngineId, KeyName>> = { deepl: 'DEEPL_API_KEY', openai: 'OPENAI_API_KEY' }

export function Ai(props: SettingsProps) {
  const { settings } = props
  const { data: info } = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  const { data: model } = useApi<LocalModelInfo>('/api/settings/local-model', { on: ['settings'] })
  const reviewer = useSetting('reviewProvider', props)
  const engine = useSetting('defaultDraftEngine', props)
  const effort = useSetting('codexEffort', props)

  // One that is configured can be chosen, and setting one up is not for this
  // page. So it is offered where it would work, and where it is chosen already.
  const isOffered = (id: string, chosen: string): boolean => id !== 'local' || chosen === 'local' || model?.state === 'installed'
  const isNotReady = info?.reviewer === reviewer.value && info.setup.steps.provider === 'missing'
  const engineKey = KEY_OF[engine.value]
  const usesLocal = reviewer.value === 'local' || engine.value === 'local'
  return (
    <>
      <Panel title={strings.reviewerTitle}>
        <RadioGroup
          label={strings.reviewer}
          options={REVIEWERS.filter((id) => isOffered(id, reviewer.value)).map((id) => ({ id, ...strings.reviewers[id] }))}
          value={reviewer.value}
          onChange={(id) => void reviewer.change(id)}
          error={reviewer.problem}
        />
        {isNotReady && (
          <Callout tone="warn" title={strings.reviewerNotReady(strings.reviewers[reviewer.value].label)} action={<Button href="/setup">{strings.setUp}</Button>}>
            {strings.reviewerNotReadyWhat}
          </Callout>
        )}
        {isAgent(reviewer.value) && <Model key={reviewer.value} {...props} agent={reviewer.value} />}
        {reviewer.value === 'codex' && (
          <Select
            label={strings.effort}
            description={strings.effortWhat}
            // A value that is no id of a list item cannot be '', so the way
            // back to the agent's own has a name here.
            options={[{ id: OWN_EFFORT, label: strings.effortDefault }, ...settings.efforts.map((id) => ({ id, label: strings.efforts[id] ?? id }))]}
            value={effort.value === '' ? OWN_EFFORT : effort.value}
            onChange={(id) => void effort.change(id === OWN_EFFORT ? '' : id)}
            error={effort.problem}
          />
        )}
        <p>{strings.judgedAgain}</p>
        {usesLocal && model !== undefined && <LocalModel model={model} />}
      </Panel>
      <Panel title={strings.batches}>
        <SettingNumber {...props} name="batchSize" label={strings.batchSize} description={strings.batchWhat} min={1} save={strings.saveBatch} missing={strings.batchMissing} />
        {settings.batchLimit !== undefined && <p>{strings.batchLimit(settings.batchLimit)}</p>}
        {settings.batchAdvised !== undefined && <Callout tone="warn">{strings.batchAdvised(settings.batchAdvised)}</Callout>}
        <SettingNumber {...props} name="consistencyTtlDays" label={strings.lookupDays} description={strings.lookupWhat} min={0} save={strings.saveLookup} missing={strings.lookupMissing} />
      </Panel>
      <Panel title={strings.engineTitle}>
        <RadioGroup
          label={strings.engine}
          options={ENGINES.filter((id) => isOffered(id, engine.value)).map((id) => ({ id, ...strings.engines[id] }))}
          value={engine.value}
          onChange={(id) => void engine.change(id)}
          error={engine.problem}
        />
        {engineKey !== undefined && settings.keys[engineKey].state === 'missing' && (
          <Callout tone="warn">{strings.engineNeedsKey(strings.engines[engine.value].label)}</Callout>
        )}
      </Panel>
      <Panel title={strings.keysTitle}>
        <p>{strings.keysWhat}</p>
        <ApiKey {...props} name="DEEPL_API_KEY" />
        <ApiKey {...props} name="OPENAI_API_KEY" />
      </Panel>
    </>
  )
}

const OWN_EFFORT = 'as-it-is'
const MODEL_SETTING = { claude: 'claudeModel', antigravity: 'antigravityModel', codex: 'codexModel' } as const satisfies Record<Agent, string>

/** The model of the reviewer that is chosen. */
function Model({ agent, ...props }: SettingsProps & { agent: Agent }) {
  const model = useSetting(MODEL_SETTING[agent], props)
  return <ModelField agent={agent} from={useModels(agent)} value={model.value} onChange={(id) => void model.change(id)} error={model.problem} />
}

function LocalModel({ model: { state, model = '' } }: { model: LocalModelInfo }) {
  if (state === 'installed') return <p>{strings.localModel.installed(model)}</p>
  return <Callout tone="warn">{state === 'none' ? strings.localModel.none : strings.localModel[state](model)}</Callout>
}
