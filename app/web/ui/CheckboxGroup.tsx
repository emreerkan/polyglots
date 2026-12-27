import Check from 'lucide-react/icons/check'
import { CheckboxButton, CheckboxField } from 'react-aria-components/Checkbox'
import { CheckboxGroup as AriaCheckboxGroup } from 'react-aria-components/CheckboxGroup'
import { Label } from 'react-aria-components/Label'
import { Help, type FieldProps } from './field.js'
import { Icon } from './Icon.js'
import type { Option } from './Select.js'
import './Checkbox.css'
import './RadioGroup.css'

export interface CheckboxGroupProps<T extends string> extends FieldProps {
  options: ReadonlyArray<Option<T>>
  /** The ids of those that are chosen. */
  value: ReadonlyArray<T>
  /** Gives them in the order of the options, whichever was chosen first. */
  onChange: (value: T[]) => void
  isDisabled?: boolean
}

/**
 * Any number of a few values, all of them to be seen: which projects to fetch.
 * For one of them use RadioGroup, and for a single yes or no a Checkbox. More
 * than about twenty need a list that can be searched.
 */
export function CheckboxGroup<T extends string>({ label, description, error, options, value, onChange, isDisabled = false }: CheckboxGroupProps<T>) {
  return (
    <AriaCheckboxGroup
      className="ui-field ui-radio-group"
      value={[...value]}
      onChange={(next) => onChange(options.map(({ id }) => id).filter((id) => next.includes(id)))}
      isDisabled={isDisabled}
      isInvalid={error !== undefined}
    >
      <Label className="ui-label">{label}</Label>
      {options.map((option) => (
        <CheckboxField key={option.id} value={option.id} className="ui-choice ui-checkbox">
          <CheckboxButton className="ui-choice-row">
            <span className="ui-mark">{value.includes(option.id) && <Icon of={Check} />}</span>
            {option.label}
          </CheckboxButton>
          <Help description={option.description} />
        </CheckboxField>
      ))}
      <Help description={description} error={error} />
    </AriaCheckboxGroup>
  )
}
