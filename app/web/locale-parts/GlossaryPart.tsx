import { api } from '../lib/api.js'
import { useAction } from '../lib/use-action.js'
import { Actions, Button, Callout, Panel, Table } from '../ui/index.js'
import { FromFile } from './FromFile.js'
import type { PartProps } from './OwnParts.js'
import { Failed, Refused } from './pieces.js'
import { strings } from './strings.js'
import { useWasGoing } from './use-works.js'

export function GlossaryPart({ locale, now, works, isBusy }: PartProps) {
  // How it went for another locale says nothing of this one.
  const work = works.data?.glossary?.locale === locale.id ? works.data.glossary : undefined
  const isNews = useWasGoing(work)
  const get = useAction(async () => {
    await api.post('/api/setup/glossary', { from: 'wporg' })
    works.reload()
  })
  return (
    <Panel title={strings.names.glossary}>
      <p>{strings.glossaryWhat}</p>
      {work?.state === 'done' && (isNews || work.from === 'file') && <Callout tone="success" isAnnounced={isNews}>{strings.gotGlossary(work.terms)}</Callout>}
      {/* Only what the list above does not say. */}
      {work?.state === 'failed' && work.problem !== 'nothing-there' && now.state !== 'failed' && <Failed title={strings.failed.glossary} problem={work.problem} isNews={isNews} />}
      {now.state === 'none' && <p>{strings.noGlossaryThere(locale.name)} <a href="/glossary?write=1">{strings.writeTerms}</a></p>}
      {work?.state === 'done' && work.removed.length > 0 && (
        <>
          <p><strong>{strings.removedTitle}</strong> {strings.removedWhat}</p>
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
        </>
      )}
      {now.state === 'here' && (
        <>
          <p>{strings.getAgainWhat}</p>
          <Actions><Button isDisabled={isBusy} isPending={get.isPending} onPress={() => void get.run()}>{strings.getAgain}</Button></Actions>
        </>
      )}
      <Refused why={get.problem} />
      <FromFile
        kind="glossary"
        what={strings.glossaryFileWhat}
        drop={strings.dropCsv}
        accept={['.csv']}
        onStarted={works.reload}
        isReading={work?.state === 'running' && work.from === 'file'}
        isBusy={isBusy}
      />
    </Panel>
  )
}
