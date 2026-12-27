import ChevronDown from 'lucide-react/icons/chevron-down'
import { Button, Label, ListBox, ListBoxItem, Popover, Select as AriaSelect, SelectValue, Text } from 'react-aria-components/Select'
import { Help, type FieldProps } from './field.js'
import { Icon } from './Icon.js'
import './Select.css'

export interface Option<T extends string = string> {
  id: T
  label: string
  description?: string
}

export interface SelectProps<T extends string> extends FieldProps {
  options: ReadonlyArray<Option<T>>
  /** null while nothing is chosen. */
  value: T | null
  onChange: (value: T) => void
  /** Stands there while nothing is chosen. */
  placeholder?: string
  isDisabled?: boolean
}

/** One line of the list, here and in ComboBox. */
export function OptionItem({ option }: { option: Option }) {
  return (
    <ListBoxItem id={option.id} textValue={option.label} className="ui-option">
      <Text slot="label">{option.label}</Text>
      {option.description !== undefined && <Text slot="description" className="ui-description">{option.description}</Text>}
    </ListBoxItem>
  )
}

/**
 * One of many values, in a list that opens. With five or fewer that a person
 * should compare, use RadioGroup, which shows them all. With more than about
 * fifteen, use ComboBox, which can be searched.
 */
export function Select<T extends string>({ label, description, error, options, value, onChange, placeholder = '', isDisabled = false }: SelectProps<T>) {
  return (
    <AriaSelect
      className="ui-field"
      value={value}
      onChange={(key) => {
        if (key !== null) onChange(key as T)
      }}
      placeholder={placeholder}
      isInvalid={error !== undefined}
      isDisabled={isDisabled}
    >
      <Label className="ui-label">{label}</Label>
      <Button className="ui-box ui-select-button">
        <SelectValue />
        <Icon of={ChevronDown} />
      </Button>
      <Help description={description} error={error} />
      <Popover className="ui-select-list">
        <ListBox>
          {options.map((option) => <OptionItem key={option.id} option={option} />)}
        </ListBox>
      </Popover>
    </AriaSelect>
  )
}
