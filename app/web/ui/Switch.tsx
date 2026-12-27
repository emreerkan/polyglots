import { SwitchButton, SwitchField } from 'react-aria-components/Switch'
import { Help, type FieldProps } from './field.js'
import './Switch.css'

export interface SwitchProps extends FieldProps {
  isSelected: boolean
  onChange: (isSelected: boolean) => void
  isDisabled?: boolean
}

/**
 * Turns a setting on or off, at once. For a choice that counts only when a
 * button is pressed later, use Checkbox.
 */
export function Switch({ label, description, error, isSelected, onChange, isDisabled = false }: SwitchProps) {
  return (
    <SwitchField className="ui-choice ui-switch" isSelected={isSelected} onChange={onChange} isDisabled={isDisabled} isInvalid={error !== undefined}>
      <SwitchButton className="ui-choice-row">
        <span className="ui-mark" />
        {label}
      </SwitchButton>
      <Help description={description} error={error} />
    </SwitchField>
  )
}
