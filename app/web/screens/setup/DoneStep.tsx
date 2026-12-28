import { useEffect, useRef, useState } from 'react'
import type { SetupAnswer, SetupWorks } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { Refused, useWorks } from '../../locale-parts/index.js'
import { Actions, Button, Callout, Panel, RadioGroup, Table, Tag } from '../../ui/index.js'
import type { StepProps } from './Step.js'
import { isStepDone, pathOf, REQUIRED, STEPS, type StepId } from './steps.js'
import { strings } from './strings.js'

type State = keyof typeof strings.stepStates
const TONES = { done: 'success', missing: 'warn', optional: 'neutral', unknown: 'neutral', running: 'accent' } as const

function stateOf({ setup }: SetupAnswer, works: SetupWorks, { id, name }: (typeof STEPS)[number]): State {
  if (id === 'ai' && works.reviewer?.state === 'running') return 'running'
  const state = setup.steps[name]
  return state === 'missing' && !REQUIRED.includes(id) ? 'optional' : state
}

/** The end, and what a person finds who comes back: each step and how it stands. */
export function DoneStep({ setup }: StepProps) {
  const works = useWorks()
  // As it was when the step was opened, so that the question does not vanish
  // under the hand of who has just answered it.
  const [isAsking] = useState(!setup.usageAnswered)
  const isFinished = setup.setup.finished === true
  const finish = useAction(() => api.post('/api/setup/finish'))
  const { run } = finish
  // Being here is what counts, as in the terminal app: from now on polyglots
  // leads nobody to the setup for what is optional.
  useEffect(() => {
    if (!isFinished) void run()
  }, [isFinished, run])

  const rows: Array<{ id: StepId; state: State }> = [
    ...STEPS.map((step) => ({ id: step.id, state: stateOf(setup, works.data ?? {}, step) })),
    { id: 'replies', state: isStepDone(setup, 'replies') ? 'done' : 'optional' },
  ]
  const isGlossaryComing = setup.setup.coming?.includes('glossary') === true
  const lacks = rows.filter(({ id, state }) => REQUIRED.includes(id) && (state === 'missing' || state === 'running'))
  // With the place where each can be put right. The glossary is in no row: the
  // list of what belongs to the locale has it.
  const missing = [
    ...lacks.map(({ id }) => ({ name: strings.steps[id], path: pathOf(id) })),
    ...(setup.setup.steps.glossary === 'missing' && !isGlossaryComing ? [{ name: strings.glossary, path: '/settings?tab=locale' }] : []),
  ]
  return (
    <>
      {missing.length > 0 ? (
        <Callout tone="warn" title={strings.isNotComplete} action={<Button href={missing[0]!.path}>{strings.goThere}</Button>}>
          {strings.isMissing(missing.map(({ name }) => name))}
        </Callout>
      ) : (
        <Panel>
          {isGlossaryComing ? <Callout title={strings.almostReady}>{strings.almostReadyWhat}</Callout> : <p>{strings.isComplete}</p>}
          {/* Above the way out: below it nobody has seen it. */}
          {isAsking && <Usage />}
          <Actions>
            <Button variant="primary" href="/review">{strings.review}</Button>
            <Button href="/fetch">{strings.fetch}</Button>
          </Actions>
        </Panel>
      )}
      {missing.length > 0 && isAsking && <Panel><Usage /></Panel>}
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
    </>
  )
}

/**
 * Nothing is chosen at first, neither answer is made to look like the right
 * one, and the way out below asks for none: no answer is a no, and it can be
 * asked again.
 */
function Usage() {
  const [saved, setSaved] = useState<'yes' | 'no' | null>(null)
  // What was pressed last, shown at once, and only until it is saved or refused.
  const [picked, setPicked] = useState<'yes' | 'no'>()
  const wanted = useRef<'yes' | 'no'>('no')
  // An answer that comes while another is on its way is saved after it, and not
  // dropped as a second press is elsewhere: a yes that was taken back would stay.
  const answer = useAction(async () => {
    for (;;) {
      const now = wanted.current
      try {
        await api.put('/api/setup/usage', { share: now === 'yes' })
        setSaved(now)
      } catch (error) {
        if (wanted.current === now) {
          setPicked(undefined)
          throw error
        }
      }
      if (wanted.current === now) return setPicked(undefined)
    }
  })
  return (
    <>
      <RadioGroup
        label={strings.usage}
        description={<>{strings.usageWhat} <a href="/settings?tab=app">{strings.usageSee}</a></>}
        options={[{ id: 'yes', label: strings.usageYes }, { id: 'no', label: strings.usageNo }]}
        value={picked ?? saved}
        onChange={(next) => {
          wanted.current = next
          setPicked(next)
          void answer.run()
        }}
      />
      {saved !== null && picked === undefined && <p>{strings.usageSaved}</p>}
      <Refused why={answer.problem} />
    </>
  )
}
