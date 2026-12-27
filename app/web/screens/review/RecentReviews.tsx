import type { RunInfo } from '../../../src/serve/api-types.js'
import { useApi } from '../../lib/use-api.js'
import { Loaded, Panel, Table, timeText } from '../../ui/index.js'
import { RunLink, runRow, RunTag, type RunRow } from '../../runs/index.js'
import { strings } from './strings.js'

const SHOWN = 10

/** Those that go on come first, or a long one would be pushed out by the short ones after it. */
function shownOf(runs: RunInfo[]): RunRow[] {
  const reviews = runs.filter((run) => run.kind === 'review')
  const isGoing = (run: RunInfo): boolean => 'elsewhere' in run || run.endedAt === undefined
  return [...reviews.filter(isGoing), ...reviews.filter((run) => !isGoing(run))].slice(0, SHOWN).map(runRow)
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
                  { id: 'file', label: strings.columns.file, render: (row) => <RunLink row={row} /> },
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
