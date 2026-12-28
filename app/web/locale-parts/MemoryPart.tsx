import type { LocaleInfo, PublishedAnswer } from '../../src/serve/api-types.js'
import { api } from '../lib/api.js'
import { useAction } from '../lib/use-action.js'
import { useApi } from '../lib/use-api.js'
import { Actions, Button, Callout, Panel } from '../ui/index.js'
import { FromFile } from './FromFile.js'
import type { PartProps } from './OwnParts.js'
import { Failed, Refused } from './pieces.js'
import { strings } from './strings.js'
import { useWasGoing } from './use-works.js'

export function MemoryPart({ locale, now, works, isBusy }: PartProps) {
  const work = works.data?.memory?.locale === locale.id ? works.data.memory : undefined
  const isNews = useWasGoing(work)
  const get = useAction(async () => {
    await api.post('/api/setup/memory', { from: 'published' })
    works.reload()
  })
  return (
    <Panel title={strings.names.memory}>
      <p>{strings.memoryWhat}</p>
      {work?.state === 'done' && (isNews || work.from === 'file') && <Callout tone="success" isAnnounced={isNews}>{strings.gotMemory(work.strings, work.added)}</Callout>}
      {work?.state === 'failed' && work.problem !== 'nothing-there' && now.state !== 'failed' && <Failed title={strings.failed.memory} problem={work.problem} isNews={isNews} />}
      {now.state === 'here' && (
        <>
          <p>{strings.memoryAdds}</p>
          <Actions><Button isDisabled={isBusy} isPending={get.isPending} onPress={() => void get.run()}>{strings.getNew}</Button></Actions>
        </>
      )}
      <Refused why={get.problem} />
      {(now.state === 'missing' || now.state === 'failed' || now.state === 'incomplete') && <WithoutIt locale={locale} />}
      <FromFile
        kind="memory"
        what={strings.memoryFileWhat}
        drop={strings.dropMemory}
        accept={['.tmx', '.po']}
        onStarted={works.reload}
        isReading={work?.state === 'running' && work.from === 'file'}
        isBusy={isBusy}
      />
    </Panel>
  )
}

/** For who does not want it: what it would be, and the way to say so. That there was no answer, the list above says already. */
function WithoutIt({ locale }: { locale: LocaleInfo }) {
  const { data } = useApi<PublishedAnswer>('/api/setup/published')
  const memory = data?.answered === true ? data.memory : undefined
  const skip = useAction(() => api.post('/api/setup/skip', { step: 'memory' }))
  return (
    <>
      {memory !== undefined && <p>{strings.publishedMemory(memory.strings, memory.projects, locale.name)}</p>}
      <Actions><Button isPending={skip.isPending} onPress={() => void skip.run()}>{strings.doWithout}</Button></Actions>
      <Refused why={skip.problem} />
    </>
  )
}
