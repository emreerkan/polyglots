import type { JobEvent, JobInfo, RunInfo } from '../../../src/serve/api-types.js'
import { useApi } from '../../lib/use-api.js'
import { Elapsed, FileField, FileUpload, LatestStrings, Lookups, ProblemReport, RecentRuns, Reply, RunControls, RunFiles, RunLasts, RunLink, runRow, RunTag, RunTime, useFileChoice } from '../../runs/index.js'
import { Button, Loaded, PageHeader, Panel, ProgressBar, Stack, Table, timeText } from '../../ui/index.js'

// What web/runs/ has, at /_ui/runs. By itself, since `p` and `x` can be on a
// page once. The runs are made up, so the server knows none of them, and a
// press on Pause shows what a refusal looks like.

const run = (patch: Partial<JobInfo> = {}): JobInfo => ({
  id: 'sample', kind: 'review', title: 'wp-plugins-woocommerce-dev-tr.po', state: 'running', startedAt: 1_798_000_000_000, pid: 1, runIds: [], files: [], ...patch,
})
const said = (...events: Array<Record<string, unknown>>): JobEvent[] => events.map((event, seq) => ({ seq, event: { t: seq, ...event } as JobEvent['event'] }))

// The page itself, which is as good as any run to show a time that goes on.
const OPENED = Date.now()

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

const STRINGS = said(
  { type: 'entries', entries: [
    { key: 'a', msgid: 'Cart', outcome: 'approved', text: 'Sepet' },
    { key: 'b', msgid: 'Order now', outcome: 'repaired', text: 'Hemen sipariş ver', was: 'Şimdi Sipariş Ver' },
    { key: 'c', msgid: 'Checkout', outcome: 'flagged', text: 'Çıkış', reason: 'the glossary says “ödeme”' },
    { key: 'd', msgid: 'Refund', outcome: 'fuzzy', text: 'İade', reason: 'two readings' },
  ] },
)

/** Sends a file for real, into the folder for the files. */
function ChosenFile() {
  const choice = useFileChoice()
  return (
    <Panel title="The file a run works on">
      <FileUpload choice={choice} />
      <FileField choice={choice} folder={undefined} />
    </Panel>
  )
}

export function Runs() {
  return (
    <>
      <PageHeader title="What a run has" actions={<Button href="/_ui">All components</Button>} />
      <Panel title="How long it goes on">
        <ProgressBar label="Batch 1 of 9" time={<Elapsed since={OPENED} />} note="Estimating after the first batch" value={0} max={9} isWorking />
        <Lookups run={{ inFlight: true, lookups: 12 }} />
        <RunTime job={{ startedAt: OPENED - 65_000 }} events={[]} />
        <p>Running <RunLasts job={{ state: 'running', startedAt: OPENED - 65_000 }} events={[]} /></p>
      </Panel>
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
      <ChosenFile />
      <LatestStrings events={STRINGS} locale="tr" note="4 of 1,359" />
      <Reply id="sample" title="Reply to the requester" isWhole first={{ templates: ['approved'], template: 'approved', reply: 'Hello @{username},\n\nI have reviewed your translations.', caution: '2 strings are flagged for you. Check the verdict sentence before you post.' }} />
      <ProblemReport job={run({ state: 'failed' })} first={{ state: 'open', name: 'reviewer', files: 1, isDebug: true }} />
      <ProblemReport job={run({ state: 'failed' })} first={{ state: 'sent', id: '1a2b3c', cut: [] }} />
      <ProblemReport job={run({ state: 'failed' })} first={{ state: 'kept', message: 'could not reach ada.tools', file: 'report-2026-12-29T10-00-00-000Z-run7.json.gz', cut: [] }} />
      <RecentRuns kind="review" title="Recent runs of a kind" empty="No review yet." />
      <LastFiles />
    </>
  )
}
