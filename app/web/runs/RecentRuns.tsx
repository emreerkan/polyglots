import type { JobKind, RunInfo } from '../../src/serve/api-types.js'
import { useApi } from '../lib/use-api.js'
import { Loaded, Panel, Table, timeText } from '../ui/index.js'
import { RunLink } from './RunLink.js'
import { runRow, type RunRow } from './run-row.js'
import { RunTag } from './RunTag.js'
import { strings } from './strings.js'

const SHOWN = 10

/** Those that go on come first, or a long one would be pushed out by the short ones after it. */
function shownOf(all: RunInfo[], kind: JobKind): RunRow[] {
  const runs = all.filter((run) => run.kind === kind)
  const isGoing = (run: RunInfo): boolean => 'elsewhere' in run || run.endedAt === undefined
  return [...runs.filter(isGoing), ...runs.filter((run) => !isGoing(run))].slice(0, SHOWN).map(runRow)
}

export interface RecentRunsProps {
  kind: JobKind
  title: string
  /** Stands there while there are none. */
  empty: string
  /** What the first column has: a file, unless it is said. */
  what?: string
}

/** The last runs of one kind, under the screen that starts them. */
export function RecentRuns({ kind, title, empty, what = strings.columns.file }: RecentRunsProps) {
  const runs = useApi<RunInfo[]>('/api/runs', { on: ['jobs'] })
  return (
    <Panel title={title}>
      <Loaded from={runs} label={strings.loadingRecent}>
        {(all) => {
          const rows = shownOf(all, kind)
          return (
            <>
              <Table
                label={title}
                rows={rows}
                empty={empty}
                columns={[
                  { id: 'file', label: what, render: (row) => <RunLink row={row} /> },
                  { id: 'state', label: strings.columns.state, render: ({ run }) => <RunTag run={run} /> },
                  { id: 'started', label: strings.columns.started, render: ({ run }) => timeText(run.startedAt) },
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
