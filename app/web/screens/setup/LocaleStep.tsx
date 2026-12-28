import { useState } from 'react'
import type { LocalesAnswer } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { api } from '../../lib/api.js'
import { localeOptions } from '../../lib/locale.js'
import { useAction } from '../../lib/use-action.js'
import { useApi } from '../../lib/use-api.js'
import { Actions, Button, ComboBox, Form, Loaded, Panel } from '../../ui/index.js'
import { Refused, StepNav, type StepProps } from './Step.js'
import { pathOf } from './steps.js'
import { strings } from './strings.js'

export function LocaleStep({ setup }: StepProps) {
  const locales = useApi<LocalesAnswer>('/api/locales', { on: ['settings'] })
  const { navigate } = useRouter()
  // Nothing is chosen for a person who has not: whoever presses the button
  // without looking would become a translator of whatever stood there.
  const [picked, setPicked] = useState<string | null>(null)
  const [isMissing, setMissing] = useState(false)
  const value = picked ?? setup.locale?.id ?? null

  const save = useAction(async () => {
    if (value !== setup.locale?.id) await api.put('/api/locale', { locale: value })
    navigate(pathOf('ai'))
  })

  return (
    <>
      <Panel>
        <Loaded from={locales} label={strings.loadingLocales}>
          {(answer) => (
            <Form onSubmit={() => (value === null ? setMissing(true) : void save.run())}>
              <ComboBox
                label={strings.locale}
                description={strings.localeHow}
                placeholder={strings.localePlaceholder}
                options={localeOptions(answer.locales)}
                value={value}
                onChange={(id) => {
                  setPicked(id)
                  setMissing(false)
                }}
                error={isMissing ? strings.localeMissing : undefined}
              />
              <Refused why={save.problem} />
              <Actions><Button isSubmit variant="primary" isPending={save.isPending}>{strings.useLocale}</Button></Actions>
            </Form>
          )}
        </Loaded>
      </Panel>
      {setup.locale === undefined && <StepNav step="locale" isDone={false} />}
    </>
  )
}
