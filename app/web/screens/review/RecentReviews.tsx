import type { JobState, RunInfo } from '../../../src/serve/api-types.js'
import { useApi } from '../../lib/use-api.js'
import { Loaded, Panel, Table, Tag, timeText, type Tone } from '../../ui/index.js'
import { strings } from './strings.js'

const SHOWN = 10

// One that goes on is neither good nor bad yet, and one that was stopped is
// as the person wanted it.
const TONES: Record<JobState, Tone> = { running: 'neutral', paused: 'neutral', stopping: 'neutral', done: 'success', stopped: 'neutral', failed: 'danger', lost: 'warn' }

interface Row {
  id: string
  title: string
  /** Without it the run cannot be opened here. */
  href?: string
  state?: JobState
  startedAt: number
}

const rowOf = (run: RunInfo): Row =>
  'elsewhere' in run
    ? { id: `elsewhere-${run.runId}`, title: run.title, startedAt: run.startedAt }
    : { id: run.id, title: run.title, href: `/review/${run.id}`, state: run.state, startedAt: run.startedAt }

/** Those that go on come first, or a long one would be pushed out by the short ones after it. */
function shownOf(runs: RunInfo[]): Row[] {
  const reviews = runs.filter((run) => run.kind === 'review')
  const isGoing = (run: RunInfo): boolean => 'elsewhere' in run || run.endedAt === undefined
  return [...reviews.filter(isGoing), ...reviews.filter((run) => !isGoing(run))].slice(0, SHOWN).map(rowOf)
}

export function RecentReviews() {
  const runs = useApi<RunInfo[]>('/api/runs', { on: ['jobs'] })
  return (
    <Panel title={strings.recent}>
      <Loaded from={runs} label={strings.loadingRecent}>
        {(all) => {
          const rows = shownOf(all)
          return (
            <>
              <Table
                label={strings.recent}
                rows={rows}
                empty={strings.noRecent}
                columns={[
                  {
                    id: 'file', label: strings.columns.file, render: ({ title, href }) => {
                      const name = <bdi dir="auto">{title}</bdi>
                      return href === undefined ? name : <a href={href}>{name}</a>
                    },
                  },
                  { id: 'state', label: strings.columns.state, render: ({ state }) => (state === undefined ? <Tag>{strings.elsewhere}</Tag> : <Tag tone={TONES[state]}>{strings.states[state]}</Tag>) },
                  { id: 'started', label: strings.columns.started, render: ({ startedAt }) => timeText(startedAt) },
                ]}
              />
              {rows.some((row) => row.href === undefined) && <p>{strings.elsewhereWhat}</p>}
            </>
          )
        }}
      </Loaded>
    </Panel>
  )
}
