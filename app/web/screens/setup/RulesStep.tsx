import type { LocaleInfo, PublishedAnswer } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { useApi } from '../../lib/use-api.js'
import { Actions, Button, Callout, Loaded, Panel, ProgressBar } from '../../ui/index.js'
import { NotAnswered } from './MemoryStep.js'
import { Failed, nameOf, Onward, Refused, StepNav, WithLocale, type StepProps } from './Step.js'
import { strings } from './strings.js'
import { useWasGoing, useWorks } from './use-works.js'

export function RulesStep({ setup }: StepProps) {
  const works = useWorks()
  // Here and not beside the work, which is gone from the page once it is done.
  const work = works.data?.rules?.locale === setup.locale?.id ? works.data?.rules : undefined
  const wasGoing = useWasGoing(work)
  const isNews = wasGoing && setup.hasRules
  return (
    <>
      <WithLocale setup={setup}>
        {(locale) => (setup.hasRules ? (
          <Callout tone="success" isAnnounced={isNews} action={<Onward step="rules" isNews={isNews} />}>{strings.hasRules(nameOf(locale))}</Callout>
        ) : (
          <Rules locale={locale} works={works} isNews={wasGoing} />
        ))}
      </WithLocale>
      <StepNav step="rules" isDone={setup.hasRules} hasOnward={setup.locale !== undefined && setup.hasRules} />
    </>
  )
}

function Rules({ locale, works, isNews }: { locale: LocaleInfo; works: ReturnType<typeof useWorks>; isNews: boolean }) {
  const published = useApi<PublishedAnswer>('/api/setup/published', { on: ['setup'] })
  const work = works.data?.rules?.locale === locale.id ? works.data.rules : undefined
  const get = useAction(async () => {
    await api.post('/api/setup/rules')
    works.reload()
  })
  return (
    <>
      {work?.state === 'failed' && <Failed title={strings.failed.rules} problem={work.problem} isNews={isNews} />}
      <Panel>
        <Loaded from={published} label={strings.loadingPublished}>
          {(answer) => {
            if (!answer.answered) return <NotAnswered onTryAgain={published.reload} />
            return (
              <>
                <p>{strings.rules[answer.rules](nameOf(locale))}</p>
                {answer.maintainers.length > 0 && <p>{strings.maintainers} <bdi dir="auto">{answer.maintainers.join(', ')}</bdi></p>}
                {work?.state === 'running' ? <ProgressBar label={strings.gettingRules} />
                : answer.rules !== 'none' && (
                  <Actions>
                    <Button variant={answer.rules === 'maintained' ? 'primary' : 'secondary'} isPending={get.isPending} onPress={() => void get.run()}>{strings.getRules}</Button>
                  </Actions>
                )}
              </>
            )
          }}
        </Loaded>
        <Refused why={get.problem} />
      </Panel>
    </>
  )
}
