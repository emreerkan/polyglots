import ChevronDown from 'lucide-react/icons/chevron-down'
import { Button, ComboBox as AriaComboBox, Input, Label, ListBox, Popover, useFilter } from 'react-aria-components/ComboBox'
import { Help } from './field.js'
import { Icon } from './Icon.js'
import { OptionItem, type SelectProps } from './Select.js'
import { strings } from './strings.js'
import './ComboBox.css'

export type ComboBoxProps<T extends string> = SelectProps<T>

/**
 * One of very many values, found by typing: the locale. It looks in the label,
 * the description and the id of each, so give a locale its English name as the
 * description. Only a value of the list can be taken. With fewer than about
 * fifteen use Select.
 */
export function ComboBox<T extends string>({ label, description, error, options, value, onChange, placeholder, isDisabled = false }: ComboBoxProps<T>) {
  const { contains } = useFilter({ sensitivity: 'base' })
  // React Aria filters by the label alone, and gives nothing else to go by.
  const wordsOf = new Map<string, string>()
  for (const { id, label: name, description: about = '' } of options) wordsOf.set(name, `${wordsOf.get(name) ?? ''} ${name} ${about} ${id}`)
  return (
    <AriaComboBox
      className="ui-field"
      value={value}
      onChange={(key) => {
        // null while the text is being changed. The value stays until there is
        // another, and comes back when the field is left.
        if (key !== null) onChange(key as T)
      }}
      defaultFilter={(name, typed) => contains(wordsOf.get(name) ?? name, typed)}
      allowsEmptyCollection
      isInvalid={error !== undefined}
      isDisabled={isDisabled}
    >
      <Label className="ui-label">{label}</Label>
      <div className="ui-combo">
        <Input className="ui-box" {...(placeholder === undefined ? {} : { placeholder })} />
        <Button className="ui-combo-button"><Icon of={ChevronDown} /></Button>
      </div>
      <Help description={description} error={error} />
      <Popover className="ui-select-list">
        <ListBox renderEmptyState={() => <div className="ui-combo-empty">{strings.nothingFits}</div>}>
          {options.map((option) => <OptionItem key={option.id} option={option} />)}
        </ListBox>
      </Popover>
    </AriaComboBox>
  )
}
