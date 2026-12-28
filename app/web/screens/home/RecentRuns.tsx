import type { JobInfo } from '../../../src/serve/api-types.js'
import { inWindow, RunLink, runRow, RunTag, type RunRow } from '../../runs/index.js'
import { Panel, Table, timeText } from '../../ui/index.js'
import { strings } from './strings.js'

const SHOWN = 20

/** What the run itself said, of which the first line is the reason and the rest, if any, is for whoever looks for the cause. The screen of the run has it all. */
// Through inWindow, as on the screen of a run: the reason is the engine's own, and names commands of a terminal.
const reasonOf = ({ run }: RunRow): string | undefined => {
  const line = 'elsewhere' in run ? undefined : run.reason?.split('\n')[0]
  return line === undefined ? undefined : inWindow(line)
}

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
          // The kind has no column of its own: with four, a narrow window has to
          // be moved sideways to see when a run ended.
          { id: 'run', label: strings.columns.run, render: (row) => <><RunLink row={row} /><p>{strings.kinds[row.run.kind] ?? row.run.kind}</p></> },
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
