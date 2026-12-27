import { Label, RadioField, RadioButton, RadioGroup as AriaRadioGroup } from 'react-aria-components/RadioGroup'
import { Help, type FieldProps } from './field.js'
import type { Option } from './Select.js'
import './RadioGroup.css'

export interface RadioGroupProps<T extends string> extends FieldProps {
  options: ReadonlyArray<Option<T>>
  /** null while nothing is chosen. */
  value: T | null
  onChange: (value: T) => void
  isDisabled?: boolean
}

/**
 * One of a few values, all of them to be seen, each with a line that helps to
 * choose. With more than about five use Select; for yes or no use Switch or
 * Checkbox.
 */
export function RadioGroup<T extends string>({ label, description, error, options, value, onChange, isDisabled = false }: RadioGroupProps<T>) {
  return (
    <AriaRadioGroup className="ui-field ui-radio-group" value={value} onChange={(next) => onChange(next as T)} isDisabled={isDisabled} isInvalid={error !== undefined}>
      <Label className="ui-label">{label}</Label>
      {options.map((option) => (
        <RadioField key={option.id} value={option.id} className="ui-choice ui-radio">
          <RadioButton className="ui-choice-row">
            <span className="ui-mark" />
            {option.label}
          </RadioButton>
          <Help description={option.description} />
        </RadioField>
      ))}
      <Help description={description} error={error} />
    </AriaRadioGroup>
  )
}
