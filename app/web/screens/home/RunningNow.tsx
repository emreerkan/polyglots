import type { JobInfo, RunInfo } from '../../../src/serve/api-types.js'
import { useJob } from '../../lib/use-job.js'
import { RunLink, runRow, RunTag, type RunRow } from '../../runs/index.js'
import { Panel, ProgressBar, Stack } from '../../ui/index.js'
import { progressOf, titleOf } from './progress.js'
import { strings } from './strings.js'

// How many are followed. Each takes a stream, and a browser has six
// connections to the server for all its windows together (web/lib/events.ts):
// with one for each of many runs, this window alone could take them all, and
// the page would ask for nothing any more. The state of the others is right all
// the same, as it comes with the list.
const FOLLOWED = 2

/** The runs that go on, those of a terminal included, as `runs` has them. */
export function RunningNow({ runs }: { runs: RunInfo[] }) {
  const followed = new Set(runs.filter((run): run is JobInfo => !('elsewhere' in run)).slice(0, FOLLOWED))
  return (
    <Panel title={strings.now}>
      {runs.map((run) => {
        const row = runRow(run)
        return !('elsewhere' in run) && followed.has(run) ? <Followed key={row.id} row={row} job={run} /> : <Line key={row.id} row={row} />
      })}
      {runs.some((run) => 'elsewhere' in run) && <p>{strings.elsewhereWhat}</p>}
    </Panel>
  )
}

function Line({ row }: { row: RunRow }) {
  return <p><RunLink row={row} /> · {strings.kinds[row.run.kind] ?? row.run.kind} <RunTag run={row.run} /></p>
}

function Followed({ row, job }: { row: RunRow; job: JobInfo }) {
  const { data, error } = useJob(job.id)
  return (
    <Stack isTight>
      {/* The state is the list's, which is as new and names every run alike. */}
      <Line row={data === undefined ? row : { ...row, run: { ...job, title: titleOf(job, data.events) } }} />
      {data !== undefined ? <ProgressBar {...progressOf(job, data.events)} /> : error === undefined && <ProgressBar label={strings.looking} />}
    </Stack>
  )
}
