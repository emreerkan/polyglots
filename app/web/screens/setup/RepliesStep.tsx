import { useState } from 'react'
import type { LocaleInfo, Settings, StarterName, TemplateList, TemplateRequest } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { useApi } from '../../lib/use-api.js'
import { Actions, Button, Form, Loaded, Panel, TextField, useToast } from '../../ui/index.js'
import { nameOf, Refused, StepNav, WithLocale, type StepProps } from './Step.js'
import { strings } from './strings.js'

/**
 * What the reply to a requester is made of. The last thing before the end: it
 * is the last thing of a review too, no review waits for it, and a template
 * belongs to a locale. Through the routes of the settings, which have the same
 * two and the checks for them.
 */
export function RepliesStep({ setup }: StepProps) {
  const { user, template } = setup.replies
  // The one main button is that for the template, while there is none.
  const isMaking = setup.locale !== undefined && !template
  return (
    <>
      <UserName />
      <WithLocale setup={setup}>{(locale) => <Template key={locale.id} locale={locale} />}</WithLocale>
      <StepNav step="replies" isDone={user || template} isQuiet={isMaking} />
    </>
  )
}

function UserName() {
  const settings = useApi<Settings>('/api/settings', { on: ['settings'] })
  const toast = useToast()
  // undefined while nothing was typed over what is set.
  const [typed, setTyped] = useState<string>()
  const save = useAction(async (wporgUsername: string) => {
    await api.put('/api/settings', { wporgUsername })
    toast(strings.userSaved, { tone: 'success' })
  })
  return (
    <Panel title={strings.userTitle}>
      <Loaded from={settings} label={strings.loadingUser}>
        {({ wporgUsername }) => (
          <Form onSubmit={() => void save.run((typed ?? wporgUsername).trim()).then((isSaved) => {
            if (!isSaved) return
            settings.reload()
            setTyped((now) => now?.trim())
          })}
          >
            <TextField label={strings.user} description={strings.userWhat} value={typed ?? wporgUsername} onChange={setTyped} error={save.problem} />
            <Actions><Button isSubmit isPending={save.isPending}>{strings.saveUser}</Button></Actions>
          </Form>
        )}
      </Loaded>
    </Panel>
  )
}

// The one that every review ends with. Settings have the other, for a refusal.
const STARTER: StarterName = 'approved'

function Template({ locale }: { locale: LocaleInfo }) {
  const list = useApi<TemplateList>('/api/settings/templates', { on: ['settings'] })
  const make = useAction(async () => {
    await api.post(`/api/settings/templates/${STARTER}`, { locale: locale.id } satisfies TemplateRequest)
    list.reload()
  })
  return (
    <Panel title={strings.templateTitle}>
      <Loaded from={list} label={strings.loadingTemplate}>
        {({ templates }) => templates.length > 0 ? (
          <p>{strings.hasTemplate(nameOf(locale))} <a href="/settings?tab=replies">{strings.changeTemplate}</a></p>
        ) : (
          <>
            <p>{strings.templateWhat(nameOf(locale))}</p>
            <Actions><Button variant="primary" isPending={make.isPending} onPress={() => void make.run()}>{strings.makeTemplate}</Button></Actions>
          </>
        )}
      </Loaded>
      <Refused why={make.problem} />
    </Panel>
  )
}
