import { useEffect, type ComponentType } from 'react'
import type { SetupAnswer } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { useApi } from '../../lib/use-api.js'
import { Callout, Loaded, PageHeader, Steps } from '../../ui/index.js'
import { configProblem } from './config-problem.js'
import { DoneStep } from './DoneStep.js'
import { DraftsStep } from './DraftsStep.js'
import { GlossaryStep } from './GlossaryStep.js'
import { LocaleStep } from './LocaleStep.js'
import { MemoryStep } from './MemoryStep.js'
import { ReviewerStep } from './ReviewerStep.js'
import { RulesStep } from './RulesStep.js'
import type { StepProps } from './Step.js'
import { firstLeft, ORDER, pathOf, STEPS, type StepId } from './steps.js'
import { strings } from './strings.js'

// Owner: Setup.

const SCREENS: Record<StepId, ComponentType<StepProps>> = {
  locale: LocaleStep,
  ai: ReviewerStep,
  drafts: DraftsStep,
  glossary: GlossaryStep,
  memory: MemoryStep,
  rules: RulesStep,
  done: DoneStep,
}

/** /setup leads to the first step that is left, and /setup/<step> is one, whether it is done or not. */
export default function SetupScreen() {
  const { segments, navigate } = useRouter()
  const step = ORDER.find((id) => id === segments[1])
  const setup = useApi<SetupAnswer>('/api/setup', { on: ['setup', 'settings'] })
  const first = setup.data === undefined ? undefined : firstLeft(setup.data)

  useEffect(() => {
    // In the place of /setup in the history, or the way back would lead here
    // again and again.
    if (step === undefined && first !== undefined) navigate(pathOf(first), { replace: true })
  }, [step, first, navigate])

  if (step === undefined) {
    return (
      <>
        <PageHeader title={strings.title} />
        <Loaded from={setup} label={strings.loading}>{() => null}</Loaded>
      </>
    )
  }
  const Screen = SCREENS[step]
  return (
    <>
      <PageHeader section={strings.section} title={strings.titles[step]}>{strings.about[step]}</PageHeader>
      <Loaded from={setup} label={strings.loading}>
        {(answer) => (
          <>
            <Steps
              label={strings.section}
              current={step}
              onSelect={(id) => navigate(pathOf(id as StepId))}
              steps={ORDER.map((id) => {
                const name = STEPS.find((one) => one.id === id)?.name
                return { id, label: strings.steps[id], isDone: name !== undefined && answer.setup.steps[name] === 'done' }
              })}
            />
            {answer.problem !== undefined && <Callout tone="danger" title={strings.problemTitle}>{configProblem(answer.problem)}</Callout>}
            <Screen setup={answer} />
          </>
        )}
      </Loaded>
    </>
  )
}
