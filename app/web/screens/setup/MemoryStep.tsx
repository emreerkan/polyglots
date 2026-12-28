import type { LocaleInfo, PublishedAnswer } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { useApi } from '../../lib/use-api.js'
import { Actions, Button, Callout, Loaded, Panel, ProgressBar } from '../../ui/index.js'
import { FromFile } from './FromFile.js'
import { Failed, nameOf, Onward, Refused, StepNav, Stop, WithLocale, type StepProps } from './Step.js'
import { pathOf } from './steps.js'
import { strings } from './strings.js'
import { useWasGoing, useWorks } from './use-works.js'

export function MemoryStep({ setup }: StepProps) {
  const { navigate } = useRouter()
  const skip = useAction(async () => {
    await api.post('/api/setup/skip', { step: 'memory' })
    navigate(pathOf('rules'))
  })
  const state = setup.setup.steps.memory
  // Passed counts as done too, and there is nothing here then.
  const isHere = setup.memoryStrings > 0 && state === 'done'
  return (
    <>
      <WithLocale setup={setup}>{(locale) => <Memory locale={locale} count={setup.memoryStrings} isHere={isHere} />}</WithLocale>
      <Refused why={skip.problem} />
      {/* Skipped for good only when there is one to skip: while nobody has answered, it is offered again the next time. */}
      <StepNav
        step="memory"
        isDone={state === 'done'}
        hasOnward={setup.locale !== undefined && isHere}
        {...(state === 'missing' && setup.locale !== undefined ? { onSkip: () => void skip.run(), isSkipping: skip.isPending } : {})}
      />
    </>
  )
}

function Memory({ locale, count, isHere }: { locale: LocaleInfo; count: number; isHere: boolean }) {
  const works = useWorks()
  const work = works.data?.memory?.locale === locale.id ? works.data.memory : undefined
  const going = works.data?.memory?.state === 'running' ? works.data.memory : undefined
  const isNews = useWasGoing(work)
  return (
    <>
      {work?.state === 'done' && <Callout tone="success" isAnnounced={isNews}>{strings.gotMemory(work.strings, work.added)}</Callout>}
      {work?.state === 'failed' && <Failed title={strings.failed.memory} problem={work.problem} isNews={isNews} />}
      <Panel title={strings.published}>
        {count > 0 && <p>{strings.hasMemory(count, nameOf(locale))}</p>}
        {isHere && <Actions><Onward step="memory" isNews={isNews && work?.state === 'done'} /></Actions>}
        {going === undefined ? (
          <Published locale={locale} isHere={count > 0} onStarted={works.reload} />
        ) : (
          <>
            <ProgressBar
              label={going.from === 'file' ? strings.readingMemory : strings.gettingMemory}
              value={going.done}
              {...(going.total === undefined ? {} : { max: going.total, note: strings.importing(going.done ?? 0, going.total) })}
            />
            <p>{strings.goesOn}</p>
            {going.from === 'file' && <Stop work="memory" />}
          </>
        )}
      </Panel>
      <FromFile
        title={strings.memoryFile}
        what={strings.memoryFileWhat}
        drop={strings.dropMemory}
        accept={['.tmx', '.po']}
        route="/api/setup/memory"
        onStarted={works.reload}
        isDisabled={going !== undefined}
      />
    </>
  )
}

function Published({ locale, isHere, onStarted }: { locale: LocaleInfo; isHere: boolean; onStarted: () => void }) {
  const published = useApi<PublishedAnswer>('/api/setup/published', { on: ['setup'] })
  const get = useAction(async () => {
    await api.post('/api/setup/memory', { from: 'published' })
    onStarted()
  })
  return (
    <Loaded from={published} label={strings.loadingPublished}>
      {(answer) => {
        if (!answer.answered) return <NotAnswered onTryAgain={published.reload} />
        if (answer.memory === undefined) return <p>{strings.noMemory(nameOf(locale))}</p>
        const { memory } = answer
        return (
          <>
            <p>{strings.publishedMemory(memory.strings, memory.projects, nameOf(locale))} {strings.memoryAdds}</p>
            <Actions>
              <Button variant={isHere ? 'secondary' : 'primary'} isPending={get.isPending} onPress={() => void get.run()}>{strings.getMemory(memory.bytes, isHere)}</Button>
            </Actions>
            <Refused why={get.problem} />
          </>
        )
      }}
    </Loaded>
  )
}

export function NotAnswered({ onTryAgain }: { onTryAgain: () => void }) {
  return (
    <Callout tone="warn" title={strings.notAnswered} action={<Button onPress={onTryAgain}>{strings.tryAgain}</Button>}>
      {strings.notAnsweredWhat}
    </Callout>
  )
}
