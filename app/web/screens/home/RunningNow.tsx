import type { ReactNode } from 'react'
import type { JobInfo, RunInfo } from '../../../src/serve/api-types.js'
import { useJob } from '../../lib/use-job.js'
import { RunLasts, RunLink, runRow, RunTag, type RunRow } from '../../runs/index.js'
import { strings as runStrings } from '../../runs/strings.js'
import { Panel, WorkItem, WorkList } from '../../ui/index.js'
import { progressOf, titleOf } from './progress.js'
import { strings } from './strings.js'

/**
 * The runs that go on, those of a terminal included, the first to start at the
 * top: a new one comes at the end and moves none of the others.
 *
 * Each is followed live, however many there are. The server says what happens
 * in all of them over the one stream that the windows share
 * (web/lib/shared-stream.ts), so another run costs its events so far, once.
 *
 * There is no button to pause or stop one, and so no `p` and no `x`, which
 * could only mean one of them: that is for the screen of the run.
 */
export function RunningNow({ runs }: { runs: RunInfo[] }) {
  const isCompact = runs.length > 1
  return (
    <Panel title={strings.now}>
      <WorkList label={strings.now}>
        {[...runs].sort((a, b) => a.startedAt - b.startedAt).map((run) => {
          const row = runRow(run)
          return 'elsewhere' in run ? <WorkItem key={row.id} {...wordsOf(row)} isCompact={isCompact} /> : <Followed key={row.id} job={run} isCompact={isCompact} />
        })}
      </WorkList>
      {runs.some((run) => 'elsewhere' in run) && <p>{runStrings.elsewhereWhat}</p>}
    </Panel>
  )
}

const wordsOf = (row: RunRow, time?: ReactNode) => ({
  title: <RunLink row={row} />,
  detail: <>{strings.kinds[row.run.kind] ?? row.run.kind} <RunTag run={row.run} /> {time}</>,
})

function Followed({ job, isCompact }: { job: JobInfo; isCompact: boolean }) {
  const { data, error } = useJob(job.id)
  // The state is the list's, which is as new and names every run alike.
  const words = data === undefined ? wordsOf(runRow(job)) : wordsOf(runRow({ ...job, title: titleOf(job, data.events) }), <RunLasts job={job} events={data.events} />)
  return <WorkItem {...words} bar={data !== undefined ? progressOf(job, data.events) : error === undefined ? { label: strings.looking } : undefined} isCompact={isCompact} />
}
