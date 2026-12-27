import { useEffect, useState, type ReactNode } from 'react'
import type { ReplyTemplate, StarterName, TemplateList } from '../../../src/serve/api-types.js'
import { api, withQuery } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { useApi } from '../../lib/use-api.js'
import { Actions, Button, Callout, Dialog, EmptyState, Form, Loaded, Panel, RadioGroup, Select, TextField, useToast } from '../../ui/index.js'
import { strings } from './strings.js'
import { useSetting, type SettingsProps } from './use-setting.js'

/** What was written and not saved, by the locale and the template it belongs to. */
export type Drafts = Record<string, string>

export interface RepliesProps {
  drafts: Drafts
  setDrafts: (next: (before: Drafts) => Drafts) => void
  /** Puts the settings around the one field here that is one of them. */
  user: (show: (props: SettingsProps) => ReactNode) => ReactNode
}

export function Replies({ drafts, setDrafts, user }: RepliesProps) {
  const list = useApi<TemplateList>('/api/settings/templates', { on: ['settings'] })
  return (
    <>
      <Loaded from={list} label={strings.loadingTemplates}>
        {({ locale, templates, starters }) =>
          locale === undefined ? (
            <EmptyState title={strings.noLocale} action={<Button href="/settings?tab=locale">{strings.locale}</Button>}>{strings.noLocaleWhat}</EmptyState>
          ) : (
            // Of one locale: the name that is chosen and a question that is
            // open mean nothing for the next.
            <Templates key={locale} locale={locale} templates={templates} starters={starters} drafts={drafts} setDrafts={setDrafts} reload={list.reload} />
          )
        }
      </Loaded>
      <Panel title={strings.userTitle}>{user((props) => <UserName {...props} />)}</Panel>
    </>
  )
}

function UserName(props: SettingsProps) {
  const { value, change, isPending, problem } = useSetting('wporgUsername', props)
  const [typed, setTyped] = useState<string>()
  return (
    // What the server refuses stays in the field, to be put right.
    <Form onSubmit={() => void change((typed ?? value).trim()).then((isSaved) => isSaved && setTyped(undefined))}>
      <TextField label={strings.user} description={strings.userWhat} value={typed ?? value} onChange={setTyped} error={problem} />
      <Actions><Button isSubmit isPending={isPending}>{strings.saveUser}</Button></Actions>
    </Form>
  )
}

interface TemplatesProps extends Pick<RepliesProps, 'drafts' | 'setDrafts'> {
  locale: string
  templates: ReplyTemplate[]
  starters: StarterName[]
  reload: () => void
}

const nameOf = (name: string): string => strings.templateNames[name] ?? name

function Templates({ locale, templates, starters, drafts, setDrafts, reload }: TemplatesProps) {
  const toast = useToast()
  const [chosen, setChosen] = useState<string>()
  const add = useAction(async (name: StarterName) => {
    await api.post(`/api/settings/templates/${name}`, { locale })
    setChosen(name)
    toast(strings.added, { tone: 'success' })
    reload()
  })
  const template = templates.find((t) => t.name === chosen) ?? templates[0]
  return (
    <Panel title={strings.templatesTitle}>
      <p>{templates.length === 0 ? strings.noTemplates : strings.templatesWhat}</p>
      {templates.length > 1 && (
        <Select label={strings.template} options={templates.map(({ name }) => ({ id: name, label: nameOf(name) }))} value={template!.name} onChange={setChosen} />
      )}
      {template !== undefined && (
        <Template key={template.name} locale={locale} template={template} isOnly={templates.length === 1} drafts={drafts} setDrafts={setDrafts} reload={reload} />
      )}
      {starters.length > 0 && (
        <Actions>
          {starters.map((name) => <Button key={name} isPending={add.isPending} onPress={() => void add.run(name)}>{strings.starters[name]}</Button>)}
        </Actions>
      )}
      {add.problem !== undefined && <Callout tone="danger" isAnnounced>{add.problem}</Callout>}
    </Panel>
  )
}

/** One template: its text, and what comes of it. Both are the source of HTML and stand in fields, as text. */
function Template({ locale, template, isOnly, drafts, setDrafts, reload }: Omit<TemplatesProps, 'templates' | 'starters'> & { template: ReplyTemplate; isOnly: boolean }) {
  const toast = useToast()
  const { name } = template
  const path = `/api/settings/templates/${encodeURIComponent(name)}`
  const draftKey = `${locale} ${name}`
  const text = drafts[draftKey] ?? template.text
  const isChanged = text !== template.text
  const [asking, setAsking] = useState<'reset' | 'remove'>()
  const [shown, setShown] = useState<'clean' | 'withProblems'>('withProblems')
  const dropDraft = (): void => setDrafts(({ [draftKey]: _gone, ...rest }) => rest)
  // A draft that says what is saved is none, and would stand over a change that
  // another window makes. Not dropped by the save itself, or the old text would
  // be here for a moment, until the answer with the new one.
  const isSettled = drafts[draftKey] === template.text
  useEffect(() => {
    if (isSettled) dropDraft()
  })
  const save = useAction(async () => {
    await api.put(path, { locale, text })
    toast(strings.saved, { tone: 'success' })
    reload()
  })
  const reset = useAction(async () => {
    await api.post(`${path}/reset`, { locale })
    dropDraft()
    toast(strings.saved, { tone: 'success' })
    reload()
  })
  const remove = useAction(async () => {
    await api.delete(withQuery(path, { locale }))
    dropDraft()
    toast(strings.removed, { tone: 'success' })
    reload()
  })
  const problem = save.problem ?? reset.problem ?? remove.problem
  const close = (): void => setAsking(undefined)
  return (
    <>
      <Form onSubmit={() => void save.run()}>
        <TextField
          label={isOnly ? nameOf(name) : strings.text}
          description={strings.textWhat}
          rows={14}
          isCatalogueText
          value={text}
          onChange={(next) => setDrafts((before) => ({ ...before, [draftKey]: next }))}
        />
        {problem !== undefined && <Callout tone="danger" isAnnounced>{problem}</Callout>}
        <Actions>
          <Button isSubmit variant="primary" isDisabled={!isChanged} isPending={save.isPending}>{strings.saveTemplate}</Button>
          {isChanged && <Button onPress={dropDraft}>{strings.undo}</Button>}
          {!template.isStarter && <Button isPending={reset.isPending} onPress={() => setAsking('reset')}>{strings.reset}</Button>}
          <Button variant="quiet" isPending={remove.isPending} onPress={() => setAsking('remove')}>{strings.remove}</Button>
        </Actions>
      </Form>
      {isChanged ? (
        <p>{strings.unsaved} {strings.previewLater}</p>
      ) : (
        <>
          <RadioGroup
            label={strings.previewOf}
            options={[{ id: 'withProblems', label: strings.previews.withProblems }, { id: 'clean', label: strings.previews.clean }]}
            value={shown}
            onChange={setShown}
          />
          <TextField label={strings.preview} rows={10} isReadOnly isCatalogueText value={template[shown]} />
        </>
      )}
      <Dialog
        title={asking === 'reset' ? strings.resetAsk : strings.removeAsk}
        isWarning
        isOpen={asking !== undefined}
        onClose={close}
        actions={
          <>
            <Button onPress={close}>{asking === 'reset' ? strings.resetKeep : strings.keepIt}</Button>
            <Button
              variant="danger"
              onPress={() => {
                close()
                void (asking === 'reset' ? reset : remove).run()
              }}
            >
              {asking === 'reset' ? strings.resetDo : strings.removeIt}
            </Button>
          </>
        }
      >
        {asking === 'reset' ? strings.resetWhat : strings.removeWhat}
      </Dialog>
    </>
  )
}
