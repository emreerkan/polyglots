import { useEffect } from 'react'
import type { SetupAnswer, SetupWorks } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { Actions, Button, Callout, Panel, Table, Tag } from '../../ui/index.js'
import { Refused, type StepProps } from './Step.js'
import { pathOf, REQUIRED, STEPS, type StepId } from './steps.js'
import { strings } from './strings.js'
import { useWorks } from './use-works.js'

type State = keyof typeof strings.stepStates
const TONES = { done: 'success', missing: 'warn', optional: 'neutral', unknown: 'neutral', running: 'accent' } as const

const WORK_OF: Partial<Record<StepId, keyof SetupWorks>> = { ai: 'reviewer', glossary: 'glossary', memory: 'memory', rules: 'rules' }

function stateOf({ setup, locale }: SetupAnswer, works: SetupWorks, { id, name }: (typeof STEPS)[number]): State {
  const kind = WORK_OF[id]
  const work = kind === undefined ? undefined : works[kind]
  if (work?.state === 'running' && (!('locale' in work) || work.locale === locale?.id)) return 'running'
  const state = setup.steps[name]
  return state === 'missing' && !REQUIRED.includes(id) ? 'optional' : state
}

/** The end, and what a person finds who comes back: each step and how it stands. */
export function DoneStep({ setup }: StepProps) {
  const works = useWorks()
  const isFinished = setup.setup.finished === true
  const finish = useAction(() => api.post('/api/setup/finish'))
  const { run } = finish
  // Being here is what counts, as in the terminal app: from now on polyglots
  // leads nobody to the setup for what is optional.
  useEffect(() => {
    if (!isFinished) void run()
  }, [isFinished, run])

  const rows = STEPS.map((step) => ({ ...step, state: stateOf(setup, works.data ?? {}, step) }))
  const missing = rows.filter(({ id, state }) => REQUIRED.includes(id) && (state === 'missing' || state === 'running'))
  return (
    <>
      {missing.length > 0 ? (
        <Callout tone="warn" title={strings.isNotComplete} action={<Button href={pathOf(missing[0]!.id)}>{strings.goThere}</Button>}>
          {strings.isMissing(missing.map(({ id }) => strings.steps[id]))}
        </Callout>
      ) : (
        <Panel>
          <p>{strings.isComplete}</p>
          <Actions>
            <Button variant="primary" href="/review">{strings.review}</Button>
            <Button href="/fetch">{strings.fetch}</Button>
          </Actions>
        </Panel>
      )}
      <Panel title={strings.summary}>
        <Table
          label={strings.summary}
          rows={rows}
          columns={[
            { id: 'step', label: strings.summaryColumns.step, render: ({ id }) => <a href={pathOf(id)}>{strings.titles[id]}</a> },
            { id: 'state', label: strings.summaryColumns.state, render: ({ state }) => <Tag tone={TONES[state]}>{strings.stepStates[state]}</Tag> },
          ]}
        />
      </Panel>
      {!setup.usageAnswered && <Usage />}
    </>
  )
}

/** Asked until it is answered, and neither answer is made to look like the right one. */
function Usage() {
  const answer = useAction((share: boolean) => api.put('/api/setup/usage', { share }))
  return (
    <Panel title={strings.usage}>
      <p>{strings.usageWhat}</p>
      <Refused why={answer.problem} />
      <Actions>
        <Button isPending={answer.isPending} onPress={() => void answer.run(false)}>{strings.usageNo}</Button>
        <Button isPending={answer.isPending} onPress={() => void answer.run(true)}>{strings.usageYes}</Button>
      </Actions>
    </Panel>
  )
}
