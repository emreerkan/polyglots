import { useState } from 'react'
import ChevronDown from 'lucide-react/icons/chevron-down'
import { Button, ComboBox as AriaComboBox, Input, Label, ListBox, Popover, useFilter } from 'react-aria-components/ComboBox'
import { Help } from './field.js'
import { Icon } from './Icon.js'
import { OptionItem, type SelectProps } from './Select.js'
import { strings } from './strings.js'
import './ComboBox.css'

// To the comparison of the browser a capital and a small letter are one, and an
// accent is none, but ı is a letter of its own. It is what a Turkish keyboard
// writes for the I of an English name, and the other way round.
const plain = (text: string): string => text.replaceAll('ı', 'i')

export type ComboBoxProps<T extends string> = SelectProps<T>

/**
 * One of very many values, found by typing: the locale. It looks in the label,
 * the description and the id of each, so give a locale its English name as the
 * description. What begins with the typed text comes before what only has it
 * somewhere, since the first is what an arrow and Enter take. Only a value of the list can be taken. With fewer than about
 * fifteen use Select.
 */
export function ComboBox<T extends string>({ label, description, error, options, value, onChange, placeholder, isDisabled = false }: ComboBoxProps<T>) {
  const filter = useFilter({ sensitivity: 'base' })
  const contains = (text: string, typed: string): boolean => filter.contains(plain(text), plain(typed))
  const begins = (text: string, typed: string): boolean => filter.startsWith(plain(text), plain(typed))
  const [typed, setTyped] = useState('')
  // The name of the value stands in the field too, once it is taken, and the
  // whole list is opened under it. Nobody has typed that.
  const isSearch = typed.trim() !== '' && typed !== options.find(({ id }) => id === value)?.label
  const rankOf = ({ id, label: name, description: about = '' }: (typeof options)[number]): number =>
    plain(id).toLowerCase() === plain(typed).toLowerCase() ? 0 : begins(name, typed) || begins(about, typed) ? 1 : 2
  // Each keeps its place among its equals.
  const inOrder = isSearch ? options.map((option) => ({ option, rank: rankOf(option) })).sort((a, b) => a.rank - b.rank).map(({ option }) => option) : options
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
      onInputChange={setTyped}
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
          {inOrder.map((option) => <OptionItem key={option.id} option={option} />)}
        </ListBox>
      </Popover>
    </AriaComboBox>
  )
}
