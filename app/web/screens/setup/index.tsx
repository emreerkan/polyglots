import { useEffect, type ComponentType } from 'react'
import type { SetupAnswer } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { SettingsProblem } from '../../broken-settings/index.js'
import { useApi } from '../../lib/use-api.js'
import { PartsStatus, useParts } from '../../locale-parts/index.js'
import { Loaded, PageHeader, Steps } from '../../ui/index.js'
import { DoneStep } from './DoneStep.js'
import { DraftsStep } from './DraftsStep.js'
import { LocaleStep } from './LocaleStep.js'
import { RepliesStep } from './RepliesStep.js'
import { ReviewerStep } from './ReviewerStep.js'
import type { StepProps } from './Step.js'
import { firstLeft, isStepDone, MOVED, ORDER, pathOf, type StepId } from './steps.js'
import { strings } from './strings.js'

// Owner: Setup.

const SCREENS: Record<StepId, ComponentType<StepProps>> = {
  locale: LocaleStep,
  ai: ReviewerStep,
  drafts: DraftsStep,
  replies: RepliesStep,
  done: DoneStep,
}

/** /setup leads to the first step that is left, and /setup/<step> is one, whether it is done or not. */
export default function SetupScreen() {
  const { segments, navigate } = useRouter()
  const step = ORDER.find((id) => id === segments[1])
  const setup = useApi<SetupAnswer>('/api/setup', { on: ['setup', 'settings'] })
  const parts = useParts()
  // An address of before leads to the first step that shows how these stand,
  // or to the one that begins them.
  const first = setup.data === undefined ? undefined : !MOVED.includes(segments[1] ?? '') ? firstLeft(setup.data) : setup.data.locale === undefined ? 'locale' : 'ai'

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
              steps={ORDER.map((id) => ({ id, label: strings.steps[id], isDone: isStepDone(answer, id) }))}
            />
            <SettingsProblem from={answer} reload={setup.reload} />
            {/* In one place through all the steps, so that it stays while the
                person goes on. Not where the locale is chosen: it is about
                the one of before then. */}
            {step !== 'locale' && answer.locale !== undefined && <PartsStatus from={parts} hasWayOut />}
            {/* With a file that cannot be read no step could save, and each would say that something is missing which may be in it. */}
            {answer.hasBrokenSettings !== true && <Screen setup={answer} />}
          </>
        )}
      </Loaded>
    </>
  )
}
