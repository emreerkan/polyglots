import type { DraftEngineId, DraftEngines, SystemInfo } from '../../../src/serve/api-types.js'
import { useApi } from '../../lib/use-api.js'
import { ModelInUse } from '../../models/index.js'
import { Button, Callout, Loaded, RadioGroup } from '../../ui/index.js'
import { strings } from './strings.js'

type Engine = DraftEngines['engines'][number]

const helpOf = ({ id, needs, model }: Engine): string | undefined => {
  if (needs !== undefined) return strings.needs[needs]
  if (id === 'none') return strings.noneWhat
  return model === undefined ? undefined : strings.localModel(model)
}

const useEngines = () => useApi<DraftEngines>('/api/draft-engines', { on: ['settings', 'setup'] })

/** The engine that a run would have: the one that is chosen, or the one of the settings. Undefined until that is known. */
export function useEngine(value: DraftEngineId | undefined): DraftEngineId | undefined {
  const chosen = useEngines().data?.chosen
  return value ?? chosen
}

export interface EngineChoiceProps {
  /** undefined: the one of the settings, until the person chooses. */
  value: DraftEngineId | undefined
  onChange: (value: DraftEngineId) => void
  /** Has who looks at the drafts. Unknown while the page asks. */
  info: SystemInfo | undefined
}

/** Who translates, and who reviews them. For Translate, and for a fetch of what is untranslated. */
export function EngineChoice({ value, onChange, info }: EngineChoiceProps) {
  const reviewer = info?.reviewer
  const engines = useEngines()
  // The engines are in the settings too, so the answer is the same problem a
  // second time. The screen has it above, with what mends it.
  if (info?.hasBrokenSettings === true) return null
  return (
    <Loaded from={engines} label={strings.loadingEngines}>
      {({ chosen, engines }) => {
        const engine = engines.find(({ id }) => id === (value ?? chosen))
        return (
          <>
            <RadioGroup
              label={strings.engine}
              options={engines.map((one) => {
                const description = helpOf(one)
                return { id: one.id, label: strings.engines[one.id], ...(description === undefined ? {} : { description }) }
              })}
              value={engine?.id ?? null}
              onChange={onChange}
            />
            {engine?.needs !== undefined && (
              <Callout tone="warn" action={<Button href="/settings?tab=ai">{strings.toSettings}</Button>}>{`${strings.engines[engine.id]}: ${helpOf(engine)}`}</Callout>
            )}
            {engine !== undefined && engine.id !== 'none' && reviewer !== undefined && (
              <>
                <p>{reviewer === 'none' ? strings.reviewedByNone : strings.reviewedBy(strings.reviewers[reviewer])}</p>
                <ModelInUse info={info} />
              </>
            )}
          </>
        )
      }}
    </Loaded>
  )
}
