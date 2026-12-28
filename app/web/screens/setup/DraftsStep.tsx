import { useState } from 'react'
import type { DraftEngineId, ReviewersAnswer, Settings } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { useApi } from '../../lib/use-api.js'
import { Refused } from '../../locale-parts/index.js'
import { Actions, Button, ExternalLink, Form, Panel, RadioGroup, TextField } from '../../ui/index.js'
import { StepNav, type StepProps } from './Step.js'
import { pathOf } from './steps.js'
import { strings } from './strings.js'

const KEYS = { deepl: 'DEEPL_API_KEY', openai: 'OPENAI_API_KEY' } as const
const needsKey = (engine: DraftEngineId | null): engine is 'deepl' | 'openai' => engine === 'deepl' || engine === 'openai'

export function DraftsStep({ setup }: StepProps) {
  // It says whether a local model is there, which the drafts can use too.
  const reviewers = useApi<ReviewersAnswer>('/api/setup/reviewers', { on: ['setup'] })
  // Which key it is that is there. Only the settings say anything of a key itself.
  const settings = useApi<Settings>('/api/settings', { on: ['settings'] })
  const { navigate } = useRouter()
  const isDone = setup.setup.steps.keys === 'done'
  // The settings always name one, also when nobody has chosen it, and a step
  // that was passed counts as done. One that could work was chosen.
  const isChosen = isDone && (!needsKey(setup.draftEngine) || setup.keys[setup.draftEngine])
  const [picked, setPicked] = useState<DraftEngineId | null>(isChosen ? setup.draftEngine : null)
  const [key, setKey] = useState('')
  const [isMissing, setMissing] = useState(false)
  const hasLocal = setup.draftEngine === 'local' || reviewers.data?.choices.some(({ id }) => id === 'local') === true
  const engines = (['deepl', 'openai', ...(hasLocal ? ['local' as const] : []), 'none'] as const).map((id) => ({ id, label: strings.engines[id], description: strings.engineCosts[id] }))
  const hasKey = needsKey(picked) && setup.keys[picked]
  const found = needsKey(picked) ? settings.data?.keys[KEYS[picked]] : undefined
  const isKeyMissing = needsKey(picked) && !hasKey && key.trim() === ''

  const save = useAction(async () => {
    // The key first: an engine without one would count as chosen.
    if (needsKey(picked) && key.trim() !== '') await api.put('/api/setup/key', { engine: picked, key })
    await api.put('/api/setup/drafts', { engine: picked })
    navigate(pathOf('replies'))
  })
  const skip = useAction(async () => {
    await api.post('/api/setup/skip', { step: 'keys' })
    navigate(pathOf('replies'))
  })

  return (
    <>
      <Panel>
        <Form onSubmit={() => (picked === null || isKeyMissing ? setMissing(true) : void save.run())}>
          <RadioGroup
            label={strings.whichEngine}
            options={engines}
            value={picked}
            onChange={(engine) => {
              setPicked(engine)
              // A key of one is nothing to the other.
              setKey('')
              setMissing(false)
            }}
            error={isMissing && picked === null ? strings.engineMissing : undefined}
          />
          {needsKey(picked) && (
            <>
              <TextField
                label={strings.key(picked)}
                type="password"
                isMono
                {...(found?.hint === undefined ? {} : { placeholder: found.hint })}
                value={key}
                onChange={setKey}
                description={!hasKey ? strings.keyHow : found?.state === 'environment' ? strings.keyOutside : strings.keyThere}
                error={isMissing && isKeyMissing ? strings.keyMissing : undefined}
              />
              <p><ExternalLink href={strings.keyPages[picked]}>{strings.keyWhere}</ExternalLink></p>
            </>
          )}
          <Refused why={save.problem} />
          <Actions><Button isSubmit variant="primary" isPending={save.isPending}>{strings.save}</Button></Actions>
        </Form>
      </Panel>
      <Refused why={skip.problem} />
      <StepNav step="drafts" isDone={isDone} isQuiet onSkip={() => void skip.run()} isSkipping={skip.isPending} />
    </>
  )
}
