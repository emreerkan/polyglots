import { useState } from 'react'
import { Actions, Button, Form, NumberField } from '../../ui/index.js'
import { useSetting, type SettingsProps } from './use-setting.js'

interface SettingNumberProps extends SettingsProps {
  name: 'batchSize' | 'consistencyTtlDays'
  label: string
  description: string
  min: number
  /** The words of its button. */
  save: string
  /** What to say of an empty field. */
  missing: string
}

/** A number, saved by its button: a field that saved each step to 100 would save fifty numbers nobody wants. */
export function SettingNumber({ name, label, description, min, save, missing, ...rest }: SettingNumberProps) {
  const { value, change, isPending, problem } = useSetting(name, rest)
  // undefined while nothing was typed over what is set.
  const [typed, setTyped] = useState<number | null>()
  const [isMissing, setMissing] = useState(false)
  const shown = typed === undefined ? value : typed
  return (
    <Form
      onSubmit={() => {
        setMissing(shown === null)
        if (shown === null) return
        // Not before it is saved: what is refused stays, to be put right.
        void change(shown).then((isSaved) => isSaved && setTyped(undefined))
      }}
    >
      <NumberField label={label} description={description} min={min} value={shown} onChange={setTyped} error={isMissing ? missing : problem} />
      <Actions><Button isSubmit isPending={isPending}>{save}</Button></Actions>
    </Form>
  )
}
