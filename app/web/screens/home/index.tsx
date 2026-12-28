import History from 'lucide-react/icons/history'
import SlidersHorizontal from 'lucide-react/icons/sliders-horizontal'
import { useEffect, useRef } from 'react'
import type { JobInfo, RunInfo, SetupInfo, SetupStepName, SystemInfo } from '../../../src/serve/api-types.js'
import { SettingsProblem } from '../../broken-settings/index.js'
import { events } from '../../lib/events.js'
import { useApi } from '../../lib/use-api.js'
import { Actions, Button, Callout, EmptyState, Loaded, PageHeader } from '../../ui/index.js'
import { RecentRuns } from './RecentRuns.js'
import { RunningNow } from './RunningNow.js'
import { strings } from './strings.js'

// Owner: Home, the runs list and notifications.

// Without these a review cannot start, or fails at once.
const NEEDED: ReadonlyArray<SetupStepName> = ['locale', 'provider', 'glossary']

/** The steps that are missing. Of those that a run can do without only until the person has been through the setup: they have seen them there, and many locales have no rules to fetch at all. Not those nobody knows of yet, as while the agents are looked for: a warning that goes away by itself teaches to overlook the next. For the same reason not those that are on their way, which are told of apart. */
const missingOf = ({ steps, finished, coming = [] }: SetupInfo): SetupStepName[] => (Object.keys(strings.steps) as SetupStepName[]).filter((step) => steps[step] === 'missing' && !coming.some((one) => one === step) && (NEEDED.includes(step) || finished !== true))

const isOver = (run: RunInfo): run is JobInfo => !('elsewhere' in run) && run.endedAt !== undefined

const ASK_AGAIN_MS = 15_000

/**
 * Asks again now and then while the window can be seen, and when the person
 * comes back to it. The server tells of its own jobs only, so without this a
 * run of a terminal would never appear here, and one that did would go on for
 * ever. Not while there is no server to ask, which the notice above the page
 * says: the list is asked for as soon as one is there.
 */
function useElsewhere(reload: () => void): void {
  useEffect(() => {
    const ask = (): void => {
      if (events.isListening()) reload()
    }
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') ask()
    }, ASK_AGAIN_MS)
    window.addEventListener('focus', ask)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', ask)
    }
  }, [reload])
}

/**
 * Has the focus go with a run that ends. Its link leaves the list of those that
 * go on, and the focus would fall to the page, from where Tab begins at the top.
 */
function useFocusOfEnded(runs: RunInfo[] | undefined): void {
  const href = useRef<string>(null)
  useEffect(() => {
    let looking: ReturnType<typeof setTimeout> | undefined
    const come = ({ target }: FocusEvent): void => {
      clearTimeout(looking)
      href.current = (target as Element).closest('.ui-works a')?.getAttribute('href') ?? null
    }
    // A press on nothing takes the focus from a link that stays. A link that is
    // taken away can say the same, and a window that goes to the back does, so
    // it is looked at a moment later what has become of it.
    const go = ({ target }: FocusEvent): void => {
      clearTimeout(looking)
      looking = setTimeout(() => {
        if ((target as Element).isConnected && document.activeElement === document.body) href.current = null
      })
    }
    document.addEventListener('focusin', come)
    document.addEventListener('focusout', go)
    return () => {
      clearTimeout(looking)
      document.removeEventListener('focusin', come)
      document.removeEventListener('focusout', go)
    }
  }, [])
  useEffect(() => {
    if (href.current === null) return
    // The table draws its rows after this.
    const frame = requestAnimationFrame(() => {
      if (href.current === null || document.activeElement !== document.body) return
      const link = [...document.querySelectorAll<HTMLElement>('main a')].find((a) => a.getAttribute('href') === href.current)
      link?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [runs])
}

/** What runs, what has ended and how, and what to do next. */
export default function HomeScreen() {
  const runs = useApi<RunInfo[]>('/api/runs', { on: ['jobs'] })
  useElsewhere(runs.reload)
  useFocusOfEnded(runs.data)
  const system = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  // Everything seems to be missing then, and no step of the setup could save.
  const isBroken = system.data?.hasBrokenSettings === true
  const missing = system.data === undefined || isBroken ? [] : missingOf(system.data.setup)
  const coming = system.data?.setup.coming ?? []
  const isNotReady = missing.some((step) => NEEDED.includes(step))
  const isEmpty = runs.data?.length === 0

  return (
    <>
      <PageHeader title={strings.title} {...(runs.data === undefined || isEmpty ? {} : { actions: <NewRun /> })} />
      <SettingsProblem from={system.data} reload={system.reload} />
      {missing.length > 0 && !(isEmpty && isNotReady) && (
        <Callout {...(isNotReady ? { tone: 'warn' as const } : {})} title={strings.notComplete} action={<Button href="/setup">{strings.setUp}</Button>}>
          {strings.missing(missing)}
        </Callout>
      )}
      {coming.length > 0 && <Callout>{strings.coming(coming)}</Callout>}
      <Loaded from={runs} label={strings.loading}>
        {(all) => {
          if (all.length > 0) {
            const going = all.filter((run) => !isOver(run))
            return (
              <>
                {going.length > 0 && <RunningNow runs={going} />}
                <RecentRuns runs={all.filter(isOver)} />
              </>
            )
          }
          return (
            <Loaded from={system} label={strings.loadingSetup}>
              {() =>
                isBroken ? null : isNotReady ? (
                  <EmptyState icon={SlidersHorizontal} title={strings.setUpFirst} action={<Button variant="primary" href="/setup">{strings.setUp}</Button>}>
                    {strings.setUpFirstWhat(strings.missing(missing))}
                  </EmptyState>
                ) : (
                  <EmptyState icon={History} title={strings.noRun} action={<Actions><NewRun isMain /></Actions>}>{strings.noRunWhat}</EmptyState>
                )
              }
            </Loaded>
          )
        }}
      </Loaded>
    </>
  )
}

function NewRun({ isMain = false }: { isMain?: boolean }) {
  return (
    <>
      <Button variant={isMain ? 'primary' : 'secondary'} href="/review">{strings.review}</Button>
      <Button href="/fetch">{strings.fetch}</Button>
    </>
  )
}
