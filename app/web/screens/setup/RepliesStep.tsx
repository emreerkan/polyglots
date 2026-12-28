import { useState } from 'react'
import type { LocaleInfo, Settings, StarterName, TemplateRequest } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { api } from '../../lib/api.js'
import { useAction, type Action } from '../../lib/use-action.js'
import { useApi, type Loaded as LoadedApi } from '../../lib/use-api.js'
import { Refused } from '../../locale-parts/index.js'
import { Actions, Button, Callout, Form, Loaded, Panel, TextField, useToast } from '../../ui/index.js'
import { nameOf, Onward, StepNav, WithLocale, type StepNavProps, type StepProps } from './Step.js'
import { pathOf } from './steps.js'
import { strings } from './strings.js'

/**
 * What the reply to a requester is made of. The last thing before the end: it
 * is the last thing of a review too, no review waits for it, and a template
 * belongs to a locale. Through the routes of the settings, which have the same
 * two and the checks for them.
 */
export function RepliesStep({ setup }: StepProps) {
  const { user, template } = setup.replies
  const { navigate } = useRouter()
  const toast = useToast()
  const settings = useApi<Settings>('/api/settings', { on: ['settings'] })
  // undefined while nothing was typed over what is set.
  const [typed, setTyped] = useState<string>()
  const save = useAction(async (wporgUsername: string) => {
    await api.put('/api/settings', { wporgUsername })
    toast(strings.userSaved, { tone: 'success' })
  })
  const name = typed?.trim()
  const isUnsaved = name !== undefined && settings.data !== undefined && name !== settings.data.wporgUsername
  // The buttons that lead on or back save it on the way. What the server refuses
  // keeps the person here, with its words at the field.
  const onLeave: StepNavProps['onLeave'] = isUnsaved ? (to) => void save.run(name).then((isSaved) => isSaved && navigate(pathOf(to))) : undefined
  const hasOnward = setup.locale !== undefined && template
  return (
    <>
      <UserName settings={settings} typed={typed} setTyped={setTyped} save={save} />
      <WithLocale setup={setup}>{(locale) => <Template key={locale.id} locale={locale} isHere={template} onLeave={onLeave} />}</WithLocale>
      {/* Quiet while the one main button is that for the template. */}
      <StepNav step="replies" isDone={user || template} isQuiet={setup.locale !== undefined} hasOnward={hasOnward} onLeave={onLeave} />
    </>
  )
}

interface UserNameProps {
  settings: LoadedApi<Settings>
  typed: string | undefined
  setTyped: (next: string | undefined) => void
  save: Action<[string]>
}

function UserName({ settings, typed, setTyped, save }: UserNameProps) {
  return (
    <Panel title={strings.userTitle}>
      <Loaded from={settings} label={strings.loadingUser}>
        {({ wporgUsername }) => (
          <Form onSubmit={() => {
            const name = (typed ?? wporgUsername).trim()
            void save.run(name).then((isSaved) => {
              if (!isSaved) return
              setTyped(name)
              settings.reload()
            })
          }}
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

/** isHere: as the setup has it, by which the nav goes too, so that there is one way on at any moment. */
function Template({ locale, isHere, onLeave }: { locale: LocaleInfo; isHere: boolean } & Pick<StepNavProps, 'onLeave'>) {
  const [isMade, setMade] = useState(false)
  const make = useAction(async () => {
    await api.post(`/api/settings/templates/${STARTER}`, { locale: locale.id } satisfies TemplateRequest)
    setMade(true)
  })
  if (isHere) {
    return (
      <Callout tone="success" isAnnounced={isMade} action={<Onward step="replies" isNews={isMade} onLeave={onLeave} />}>
        {strings.hasTemplate(nameOf(locale))} <a href="/settings?tab=replies">{strings.changeTemplate}</a>
      </Callout>
    )
  }
  return (
    <Panel title={strings.templateTitle}>
      <p>{strings.templateWhat(nameOf(locale))}</p>
      {/* Pending until the setup has heard of it, or a second press would be refused. */}
      <Actions><Button variant="primary" isPending={make.isPending || isMade} onPress={() => void make.run()}>{strings.makeTemplate}</Button></Actions>
      <Refused why={make.problem} />
    </Panel>
  )
}
