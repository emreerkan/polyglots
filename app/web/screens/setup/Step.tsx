import type { ReactNode } from 'react'
import type { LocaleInfo, SetupAnswer } from '../../../src/serve/api-types.js'
import { Actions, Button, Callout } from '../../ui/index.js'
import { beside, pathOf, type StepId } from './steps.js'
import { strings } from './strings.js'

/** What each step is given. */
export interface StepProps {
  setup: SetupAnswer
}

/** The locale in a sentence of this English page. */
export const nameOf = (locale: LocaleInfo): string => locale.name

export interface StepNavProps {
  step: StepId
  /** Leads on with "Next". Otherwise with words that say something is left. */
  isDone: boolean
  /** The step has a button of its own that is the one to press. */
  isQuiet?: boolean
  /** Other words than "Next", for a step where that could be read as taking what was picked. */
  next?: string
  /** What to do before going on, for a step that counts as done when it is skipped. */
  onSkip?: () => void
  isSkipping?: boolean
  /** The step shows the way on itself, with `Onward`: here is only the way back. */
  hasOnward?: boolean
  /** Leads to the other step in the place of the link, for one that has something to save first. */
  onLeave?: ((to: StepId) => void) | undefined
}

/** To another step: a link, or `onLeave` where that is given. */
const wayTo = (to: StepId, onLeave: StepNavProps['onLeave']): { href: string } | { onPress: () => void } => (onLeave === undefined ? { href: pathOf(to) } : { onPress: () => onLeave(to) })

/**
 * The way on, in the place where the button for the step's work was: once that
 * is done, this is the main one. The nav under the step is easily missed, below
 * what else the step offers. `isNews`: the work has ended just now.
 */
export function Onward({ step, isNews, onLeave }: { step: StepId; isNews: boolean } & Pick<StepNavProps, 'onLeave'>) {
  return <Button variant="primary" {...wayTo(beside(step, 1)!, onLeave)} isPulsing={isNews} takesFocus={isNews}>{strings.next}</Button>
}

/** The way back and on, the same under each step. Every step can be passed: what is missing is said at the end. */
export function StepNav({ step, isDone, isQuiet = false, next = strings.next, onSkip, isSkipping = false, hasOnward = false, onLeave }: StepNavProps) {
  const before = beside(step, -1)
  const after = beside(step, 1)
  return (
    <Actions>
      {after !== undefined && !hasOnward &&
        (isDone ? <Button variant={isQuiet ? 'secondary' : 'primary'} {...wayTo(after, onLeave)}>{next}</Button>
        : onSkip !== undefined ? <Button isPending={isSkipping} onPress={onSkip}>{strings.later}</Button>
        : <Button {...wayTo(after, onLeave)}>{strings.skip}</Button>)}
      {before !== undefined && <Button variant="quiet" {...wayTo(before, onLeave)}>{strings.back}</Button>}
    </Actions>
  )
}

/** For a step that belongs to a locale: it is given one, or the way to choose it stands there. */
export function WithLocale({ setup, children }: StepProps & { children: (locale: LocaleInfo) => ReactNode }) {
  if (setup.locale !== undefined) return children(setup.locale)
  return (
    <Callout tone="warn" title={strings.needsLocale} action={<Button href={pathOf('locale')}>{strings.chooseLocale}</Button>}>
      {strings.needsLocaleWhy}
    </Callout>
  )
}
