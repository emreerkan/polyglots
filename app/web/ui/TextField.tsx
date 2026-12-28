import type { Ref } from 'react'
import { Input, Label, TextArea, TextField as AriaTextField } from 'react-aria-components/TextField'
import { Help, type FieldProps } from './field.js'

export interface TextFieldProps extends FieldProps {
  value: string
  /** Not needed for one that is only read. */
  onChange?: (value: string) => void
  type?: 'text' | 'password' | 'search' | 'url'
  placeholder?: string
  /** Makes it a box of that many lines. */
  rows?: number
  /** For code, keys and addresses. */
  isMono?: boolean
  /** Can be selected and copied, not changed. */
  isReadOnly?: boolean
  isDisabled?: boolean
  /** For the focus, when what had it goes away. Only of a field of one line. */
  inputRef?: Ref<HTMLInputElement>
  /** Text of a catalogue: it is shown in its own direction. */
  isCatalogueText?: boolean
}

/**
 * Text that a person types, or HTML source and other text to copy with `rows`
 * and `isReadOnly`. Not for one of a few values (Select, RadioGroup).
 */
export function TextField({ label, description, error, value, onChange, type = 'text', placeholder, rows, isMono = false, isReadOnly = false, isDisabled = false, isCatalogueText = false, inputRef }: TextFieldProps) {
  const box = {
    className: `ui-box${isMono ? ' ui-box-mono' : ''}`,
    ...(placeholder === undefined ? {} : { placeholder }),
    ...(isCatalogueText ? { dir: 'auto' as const } : {}),
  }
  return (
    <AriaTextField
      className="ui-field"
      type={type}
      value={value}
      onChange={(next) => onChange?.(next)}
      isInvalid={error !== undefined}
      isReadOnly={isReadOnly}
      isDisabled={isDisabled}
      // Keys and addresses, not a person's data: nothing the browser offers
      // here fits, and a password manager would offer to keep an API key.
      autoComplete="off"
      spellCheck={isMono || type !== 'text' ? 'false' : 'true'}
    >
      <Label className="ui-label">{label}</Label>
      {rows === undefined ? <Input {...box} {...(inputRef === undefined ? {} : { ref: inputRef })} /> : <TextArea {...box} rows={rows} />}
      <Help description={description} error={error} />
    </AriaTextField>
  )
}
