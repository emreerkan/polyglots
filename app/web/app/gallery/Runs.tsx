import type { JobEvent, JobInfo, RunInfo } from '../../../src/serve/api-types.js'
import { useApi } from '../../lib/use-api.js'
import { RunControls, RunFiles, RunLink, runRow, RunTag } from '../../runs/index.js'
import { Button, Loaded, PageHeader, Panel, Stack, Table, timeText } from '../../ui/index.js'

// What web/runs/ has, at /_ui/runs. By itself, since `p` and `x` can be on a
// page once. The runs are made up, so the server knows none of them, and a
// press on Pause shows what a refusal looks like.

const run = (patch: Partial<JobInfo> = {}): JobInfo => ({
  id: 'sample', kind: 'review', title: 'wp-plugins-woocommerce-dev-tr.po', state: 'running', startedAt: 1_798_000_000_000, pid: 1, runIds: [], files: [], ...patch,
})
const said = (...events: Array<Record<string, unknown>>): JobEvent[] => events.map((event, seq) => ({ seq, event: { t: seq, ...event } as JobEvent['event'] }))

const REFUSED = said(
  { type: 'error', message: 'Claude is not signed in. Run claude in a terminal and sign in.' },
  { type: 'stopping', cause: 'refused', at: 1 },
)

const STATES: RunInfo[] = [
  ...(['running', 'paused', 'stopping', 'done', 'stopped', 'failed', 'lost'] as const).map((state) => run({ id: state, state })),
  { elsewhere: true, runId: 1, kind: 'review', title: 'wp-themes-twentytwentysix-tr.po', startedAt: 1_798_000_000_000 },
]

function Controls({ title, job, events = [] }: { title: string; job: JobInfo; events?: JobEvent[] }) {
  return (
    <Panel title={title}>
      <RunControls job={job} events={events} stopTitle="Stop this review?" onControlled={() => {}}>What is reviewed is kept.</RunControls>
    </Panel>
  )
}

function LastFiles() {
  const runs = useApi<RunInfo[]>('/api/runs', { on: ['jobs'] })
  return (
    <Panel title="The files of your last run that has any">
      <Loaded from={runs} label="Loading your runs">
        {(all) => {
          const last = all.find((one): one is JobInfo => 'state' in one && one.state === 'done')
          return last === undefined ? <p>No run has finished yet, so there is nothing to show here.</p> : <Stack><RunFiles job={last} isMain /></Stack>
        }}
      </Loaded>
    </Panel>
  )
}

export function Runs() {
  return (
    <>
      <PageHeader title="What a run has" actions={<Button href="/_ui">All components</Button>} />
      <Controls title="A run that goes on" job={run()} />
      <Controls title="One that the person has stopped" job={run({ state: 'stopping' })} />
      <Controls title="One that stops itself" job={run({ state: 'stopping' })} events={REFUSED} />
      <Panel title="In a list">
        <Table
          label="Runs"
          rows={STATES.map(runRow)}
          columns={[
            { id: 'file', label: 'File', render: (row) => <RunLink row={row} /> },
            { id: 'state', label: 'State', render: ({ run }) => <RunTag run={run} /> },
            { id: 'started', label: 'Started', render: ({ run }) => timeText(run.startedAt) },
          ]}
        />
      </Panel>
      <LastFiles />
    </>
  )
}
