import type { LocaleInfo, PublishedAnswer } from '../../src/serve/api-types.js'
import { api } from '../lib/api.js'
import { useAction } from '../lib/use-action.js'
import { useApi } from '../lib/use-api.js'
import { Actions, Button, Panel } from '../ui/index.js'
import type { PartProps } from './OwnParts.js'
import { Failed, Refused } from './pieces.js'
import { strings } from './strings.js'
import { useWasGoing } from './use-works.js'

export function RulesPart({ locale, now, works }: PartProps) {
  const work = works.data?.rules?.locale === locale.id ? works.data.rules : undefined
  const isNews = useWasGoing(work)
  return (
    <Panel title={strings.names.rules}>
      <p>{strings.rulesWhat}</p>
      {work?.state === 'failed' && work.problem !== 'nothing-there' && now.state !== 'failed' && <Failed title={strings.failed.rules} problem={work.problem} isNews={isNews} />}
      {now.state === 'none' && (now.hasDraft === true ? <Draft locale={locale} onStarted={works.reload} /> : <p>{strings.rules.none(locale.name)}</p>)}
    </Panel>
  )
}

/** Taken only by a person who has read that it is one. */
function Draft({ locale, onStarted }: { locale: LocaleInfo; onStarted: () => void }) {
  const { data } = useApi<PublishedAnswer>('/api/setup/published')
  const maintainers = data?.answered === true ? data.maintainers : []
  const get = useAction(async () => {
    await api.post('/api/setup/rules')
    onStarted()
  })
  return (
    <>
      <p>{strings.rules.draft(locale.name)}</p>
      {maintainers.length > 0 && <p>{strings.maintainers} <bdi dir="auto">{maintainers.join(', ')}</bdi></p>}
      <Actions><Button isPending={get.isPending} onPress={() => void get.run()}>{strings.useDraft}</Button></Actions>
      <Refused why={get.problem} />
    </>
  )
}
