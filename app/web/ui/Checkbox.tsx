import Check from 'lucide-react/icons/check'
import Minus from 'lucide-react/icons/minus'
import { CheckboxButton, CheckboxField } from 'react-aria-components/Checkbox'
import { Help, type FieldProps } from './field.js'
import { Icon } from './Icon.js'
import './Checkbox.css'

export interface CheckboxProps extends FieldProps {
  isSelected: boolean
  onChange: (isSelected: boolean) => void
  /** Stands for several, of which some are chosen. */
  isIndeterminate?: boolean
  isDisabled?: boolean
}

/**
 * Chooses something for the button that comes after it, or one of several in a
 * list. For a setting that changes at once, use Switch.
 */
export function Checkbox({ label, description, error, isSelected, onChange, isIndeterminate = false, isDisabled = false }: CheckboxProps) {
  return (
    <CheckboxField
      className="ui-choice ui-checkbox"
      isSelected={isSelected}
      onChange={onChange}
      isIndeterminate={isIndeterminate}
      isDisabled={isDisabled}
      isInvalid={error !== undefined}
    >
      <CheckboxButton className="ui-choice-row">
        <span className="ui-mark">{isIndeterminate ? <Icon of={Minus} /> : isSelected && <Icon of={Check} />}</span>
        {label}
      </CheckboxButton>
      <Help description={description} error={error} />
    </CheckboxField>
  )
}
