import { useState } from 'react'
import type { LocalePart, PartsAnswer, PartState } from '../../src/serve/api-types.js'
import { api } from '../lib/api.js'
import { useAction } from '../lib/use-action.js'
import type { Loaded as LoadedApi } from '../lib/use-api.js'
import { Button, Callout, Loaded, Panel, StatusList, type StatusItem } from '../ui/index.js'
import { strings } from './strings.js'

const PARTS: readonly LocalePart[] = ['glossary', 'memory', 'rules']

/** What a row says of a state. The button for it is the row's. */
function look(part: LocalePart, now: PartState): Pick<StatusItem, 'state' | 'tone' | 'detail' | 'isWorking'> {
  switch (now.state) {
    case 'here': return { tone: 'success', state: now.count === undefined ? strings.states.here : part === 'glossary' ? strings.terms(now.count) : strings.strings(now.count) }
    case 'running': return { isWorking: true, state: now.done === undefined || now.total === undefined ? strings.states.running : strings.progress(now.done, now.total) }
    case 'waiting': return { state: strings.states.waiting, detail: strings.waitsWhat }
    // No warning: most locales have not all of it, and nobody here can change that.
    case 'none': return now.hasDraft === true ? { state: strings.states.draft, detail: strings.draftWhat } : { state: strings.states.none }
    case 'failed': return { tone: 'warn', state: now.isIncomplete === true ? strings.states.incomplete : strings.states.failed, detail: strings.problems[now.problem] }
    case 'incomplete': return { tone: 'warn', state: strings.states.incomplete, detail: strings.incompleteWhat }
    default: return { state: strings.states[now.state] }
  }
}

/**
 * How the glossary, the memory and the rules of the locale stand, which the
 * server fetches by itself. Nothing while there is no locale.
 *
 * hasWayOut: with the link to the settings, for who has files of their own.
 */
export function PartsStatus({ from, hasWayOut = false }: { from: LoadedApi<PartsAnswer>; hasWayOut?: boolean }) {
  const [asked, setAsked] = useState<LocalePart>()
  const get = useAction(async (part: LocalePart) => {
    setAsked(part)
    await api.post<PartsAnswer>('/api/setup/parts', { part })
    from.reload()
  })
  return (
    <Loaded from={from} label={strings.loadingParts}>
      {({ locale, parts }) => locale !== undefined && parts !== undefined && (
        <Panel title={strings.partsOf(locale.name)}>
          <StatusList
            // Another locale is no news of the one before.
            key={locale.id}
            label={strings.partsOf(locale.name)}
            items={PARTS.map((part) => {
              const { state } = parts[part]
              const words = state === 'failed' || state === 'incomplete' ? strings.tryAgain : state === 'missing' || state === 'declined' ? strings.download : undefined
              return {
                id: part, label: strings.names[part], ...look(part, parts[part]),
                ...(words === undefined ? {} : { action: <Button isPending={get.isPending && asked === part} onPress={() => void get.run(part)}>{words}</Button> }),
              }
            })}
          />
          {get.problem !== undefined && <Callout tone="danger" isAnnounced>{get.problem}</Callout>}
          {hasWayOut && <p><a href="/settings?tab=locale">{strings.ownFiles}</a></p>}
        </Panel>
      )}
    </Loaded>
  )
}
