import type { JobInfo } from '../../../src/serve/api-types.js'
import { RunLink, runRow, RunTag, type RunRow } from '../../runs/index.js'
import { Panel, Table, timeText } from '../../ui/index.js'
import { strings } from './strings.js'

const SHOWN = 20

/** What the run itself said, of which the first line is the reason and the rest, if any, is for whoever looks for the cause. The screen of the run has it all. */
const reasonOf = ({ run }: RunRow): string | undefined => ('elsewhere' in run ? undefined : run.reason?.split('\n')[0])

/** The runs that are over, the last to end first, and how each ended. */
export function RecentRuns({ runs }: { runs: JobInfo[] }) {
  const rows = [...runs].sort((a, b) => b.endedAt! - a.endedAt!).map(runRow)
  return (
    <Panel title={strings.recent}>
      <Table
        label={strings.recent}
        rows={rows}
        limit={SHOWN}
        empty={strings.noRecent}
        columns={[
          { id: 'run', label: strings.columns.run, render: (row) => <RunLink row={row} /> },
          { id: 'kind', label: strings.columns.kind, render: ({ run }) => strings.kinds[run.kind] ?? run.kind },
          {
            id: 'state',
            label: strings.columns.state,
            render: (row) => {
              const reason = reasonOf(row)
              return <><RunTag run={row.run} />{reason !== undefined && <p>{reason}</p>}</>
            },
          },
          { id: 'ended', label: strings.columns.ended, render: ({ run }) => timeText((run as JobInfo).endedAt!) },
        ]}
      />
    </Panel>
  )
}
