import Minus from 'lucide-react/icons/minus'
import Plus from 'lucide-react/icons/plus'
import { Button, Group, Input, Label, NumberField as AriaNumberField } from 'react-aria-components/NumberField'
import { Help, type FieldProps } from './field.js'
import { Icon } from './Icon.js'
import './NumberField.css'

export interface NumberFieldProps extends FieldProps {
  /** null while the field is empty. */
  value: number | null
  /** Called when the field is left, or Enter or one of its buttons is pressed, and not at each digit. */
  onChange: (value: number | null) => void
  /** A smaller number that is typed becomes this one. */
  min?: number
  max?: number
  isDisabled?: boolean
}

/**
 * A number that a person sets: the batch size. Not for digits that are a name,
 * an id or a port to copy, which are a TextField, nor for one of a few numbers,
 * which are a Select. The buttons go by one: React Aria's own step also moves
 * what is there already, and a setting of 100 would stand here as 101.
 */
export function NumberField({ label, description, error, value, onChange, min, max, isDisabled = false }: NumberFieldProps) {
  return (
    <AriaNumberField
      className="ui-field"
      // React Aria has NaN for an empty field.
      value={value ?? Number.NaN}
      onChange={(next) => onChange(Number.isNaN(next) ? null : next)}
      {...(min === undefined ? {} : { minValue: min })}
      {...(max === undefined ? {} : { maxValue: max })}
      isInvalid={error !== undefined}
      isDisabled={isDisabled}
    >
      <Label className="ui-label">{label}</Label>
      <Group className="ui-number">
        <Input className="ui-box" />
        <Button slot="decrement" className="ui-number-button"><Icon of={Minus} /></Button>
        <Button slot="increment" className="ui-number-button"><Icon of={Plus} /></Button>
      </Group>
      <Help description={description} error={error} />
    </AriaNumberField>
  )
}
