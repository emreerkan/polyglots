import History from 'lucide-react/icons/history'
import SlidersHorizontal from 'lucide-react/icons/sliders-horizontal'
import { useEffect } from 'react'
import type { JobInfo, RunInfo, SetupInfo, SetupStepName, SystemInfo } from '../../../src/serve/api-types.js'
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
 * Asks again now and then while a run of a terminal is in the list, and when
 * the person comes back to the window. The server tells of its own jobs only,
 * so without this such a run would go on here for ever.
 */
function useElsewhere(runs: RunInfo[] | undefined, reload: () => void): void {
  const hasElsewhere = runs?.some((run) => 'elsewhere' in run) === true
  useEffect(() => {
    if (!hasElsewhere) return
    const timer = setInterval(reload, ASK_AGAIN_MS)
    window.addEventListener('focus', reload)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', reload)
    }
  }, [hasElsewhere, reload])
}

/** What runs, what has ended and how, and what to do next. */
export default function HomeScreen() {
  const runs = useApi<RunInfo[]>('/api/runs', { on: ['jobs'] })
  useElsewhere(runs.data, runs.reload)
  const system = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  const missing = system.data === undefined ? [] : missingOf(system.data.setup)
  const coming = system.data?.setup.coming ?? []
  const isNotReady = missing.some((step) => NEEDED.includes(step))
  const isEmpty = runs.data?.length === 0

  return (
    <>
      <PageHeader title={strings.title} {...(runs.data === undefined || isEmpty ? {} : { actions: <NewRun /> })} />
      {system.data?.problem !== undefined && <Callout tone="danger" title={strings.problemTitle}>{system.data.problem}</Callout>}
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
                isNotReady ? (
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
