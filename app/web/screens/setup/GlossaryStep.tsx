import type { LocaleInfo } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { Actions, Button, Callout, Panel, ProgressBar, Table } from '../../ui/index.js'
import { FromFile } from './FromFile.js'
import { Failed, nameOf, Onward, Refused, StepNav, Stop, WithLocale, type StepProps } from './Step.js'
import { strings } from './strings.js'
import { useWasGoing, useWorks } from './use-works.js'

export function GlossaryStep({ setup }: StepProps) {
  return (
    <>
      <WithLocale setup={setup}>{(locale) => <Glossary locale={locale} isHere={setup.glossaryTerms > 0} />}</WithLocale>
      <StepNav step="glossary" isDone={setup.glossaryTerms > 0} hasOnward={setup.locale !== undefined && setup.glossaryTerms > 0} />
    </>
  )
}

function Glossary({ locale, isHere }: { locale: LocaleInfo; isHere: boolean }) {
  const works = useWorks()
  // How it went for another locale says nothing of this one.
  const work = works.data?.glossary?.locale === locale.id ? works.data.glossary : undefined
  const isGoing = works.data?.glossary?.state === 'running'
  const isNews = useWasGoing(work)
  const get = useAction(async () => {
    await api.post('/api/setup/glossary', { from: 'wporg' })
    works.reload()
  })
  return (
    <>
      {work?.state === 'done' && <Callout tone="success" isAnnounced={isNews}>{strings.gotGlossary(work.terms)}</Callout>}
      {work?.state === 'failed' && (
        <Failed title={strings.failed.glossary} problem={work.problem} isNews={isNews}>
          {work.problem === 'nothing-there' ? <p>{strings.noGlossaryThere(nameOf(locale))} <a href="/glossary">{strings.writeTerms}</a></p> : undefined}
        </Failed>
      )}
      {work?.state === 'done' && work.removed.length > 0 && (
        <Panel title={strings.removedTitle}>
          <p>{strings.removedWhat}</p>
          <Table
            label={strings.removedTitle}
            // A term can be there twice, as a noun and as a verb.
            rows={work.removed.map((one, i) => ({ ...one, id: String(i) }))}
            columns={[
              { id: 'term', label: strings.removedColumns.term, render: ({ term }) => <bdi dir="auto">{term}</bdi> },
              { id: 'mine', label: strings.removedColumns.mine, render: ({ mine }) => (mine === undefined ? strings.removedMine : <bdi dir="auto">{mine}</bdi>) },
              { id: 'theirs', label: strings.removedColumns.theirs, render: ({ theirs }) => (theirs.length === 0 ? strings.removedTheirs : <bdi dir="auto">{theirs.join(', ')}</bdi>) },
            ]}
          />
        </Panel>
      )}
      <Panel title={strings.glossaryFrom}>
        <p>{isHere ? strings.hasGlossary(nameOf(locale)) : strings.noGlossary(nameOf(locale))}</p>
        {isHere && <Actions><Onward step="glossary" isNews={isNews && work?.state === 'done'} /></Actions>}
        {isGoing ? (
          <>
            <ProgressBar label={works.data?.glossary?.from === 'file' ? strings.readingGlossary : strings.gettingGlossary} />
            <p>{strings.goesOn}</p>
            {works.data?.glossary?.from === 'file' && <Stop work="glossary" />}
          </>
        ) : (
          <>
            {isHere && <p>{strings.getAgainWhat}</p>}
            <Actions>
              <Button variant={isHere ? 'secondary' : 'primary'} isPending={get.isPending} onPress={() => void get.run()}>{isHere ? strings.getAgain : strings.getGlossary}</Button>
            </Actions>
          </>
        )}
        <Refused why={get.problem} />
      </Panel>
      <FromFile
        title={strings.glossaryFile}
        what={strings.glossaryFileWhat}
        drop={strings.dropCsv}
        accept={['.csv']}
        route="/api/setup/glossary"
        onStarted={works.reload}
        isDisabled={isGoing}
      />
    </>
  )
}
