import { useState } from 'react'
import type { KeyName } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { Actions, Button, Dialog, Form, TextField, useToast } from '../../ui/index.js'
import { strings } from './strings.js'
import type { SettingsProps } from './use-setting.js'

/** A key goes in here and never comes back: the field is empty again once it is saved. In its place stands how the saved one begins and ends, which is all that the page knows of it. */
export function ApiKey({ name, settings, reload }: SettingsProps & { name: KeyName }) {
  const toast = useToast()
  const [value, setValue] = useState('')
  const [isAsking, setAsking] = useState(false)
  const path = `/api/settings/keys/${name}`
  const save = useAction(async () => {
    await api.put(path, { value })
    setValue('')
    toast(strings.keySaved, { tone: 'success' })
  })
  const remove = useAction(async () => {
    await api.delete(path)
    toast(strings.keyRemoved, { tone: 'success' })
  })
  const { state, hint } = settings.keys[name]
  const label = strings.keyNames[name]
  return (
    <>
      <Form onSubmit={() => void save.run().then(reload)}>
        <TextField label={label} description={strings.keyStates[state]} type="password" isMono {...(hint === undefined ? {} : { placeholder: hint })} value={value} onChange={setValue} error={save.problem ?? remove.problem} />
        <Actions>
          <Button isSubmit isPending={save.isPending}>{strings.saveKey(label)}</Button>
          {state === 'saved' && <Button variant="quiet" isPending={remove.isPending} onPress={() => setAsking(true)}>{strings.removeKey(label)}</Button>}
        </Actions>
      </Form>
      <Dialog
        title={strings.removeKeyAsk(label)}
        isWarning
        isOpen={isAsking}
        onClose={() => setAsking(false)}
        actions={
          <>
            <Button onPress={() => setAsking(false)}>{strings.keepIt}</Button>
            <Button
              variant="danger"
              onPress={() => {
                setAsking(false)
                void remove.run().then(reload)
              }}
            >
              {strings.removeIt}
            </Button>
          </>
        }
      >
        {strings.removeKeyWhat}
      </Dialog>
    </>
  )
}
