import Check from 'lucide-react/icons/check'
import { Button as AriaButton } from 'react-aria-components/Button'
import { Icon } from './Icon.js'
import { strings } from './strings.js'
import './Steps.css'

export interface Step {
  id: string
  label: string
  isDone?: boolean
}

export interface StepsProps {
  /** What the steps lead to, for a screen reader. */
  label: string
  steps: ReadonlyArray<Step>
  /** The id of the one that is shown. */
  current: string
  /** Lets the person go to a step that is done. */
  onSelect?: (id: string) => void
}

/** Where a person is in something that has an order, two to about seven steps. For work of the computer, use ProgressBar. */
export function Steps({ label, steps, current, onSelect }: StepsProps) {
  return (
    <ol className="ui-steps" aria-label={label}>
      {steps.map((step, i) => {
        const isCurrent = step.id === current
        const isDone = step.isDone === true && !isCurrent
        const inside = (
          <>
            <span className="ui-step-mark" aria-hidden="true">{isDone ? <Icon of={Check} /> : i + 1}</span>
            {step.label}
            {isDone && <span className="ui-hidden"> ({strings.stepDone})</span>}
          </>
        )
        return (
          <li key={step.id} className={`ui-step${isDone ? ' ui-step-done' : ''}`} {...(isCurrent ? { 'aria-current': 'step' as const } : {})}>
            {isDone && onSelect ? <AriaButton className="ui-step-button" onPress={() => onSelect(step.id)}>{inside}</AriaButton> : inside}
          </li>
        )
      })}
    </ol>
  )
}
