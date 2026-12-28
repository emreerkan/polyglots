import RotateCcw from 'lucide-react/icons/rotate-ccw'
import type { JobInfo } from '../../../src/serve/api-types.js'
import type { ProgressState } from '../../../src/progress/translate.js'
import { withQuery } from '../../lib/api.js'
import { inWindow, RunFiles } from '../../runs/index.js'
import { Button, Callout, Panel } from '../../ui/index.js'
import { Counts } from './Progress.js'
import { strings } from './strings.js'

interface ResultProps {
  job: JobInfo
  state: ProgressState
  /** What the run said went wrong. */
  errors: string[]
  /** It has ended while the page showed it. */
  isNews: boolean
}

/** A translation that is over: how it ended, what came of it, and what to do next. */
export function Result({ job, state, errors, isNews }: ResultProps) {
  const { summary } = state
  return (
    <>
      <Ending job={job} state={state} errors={errors} isNews={isNews} />
      {(summary !== undefined || state.started) && (
        <Panel title={summary === undefined ? strings.soFar : strings.result}>
          <Counts state={state} />
          {state.fuzzy > 0 && <p>{strings.checkFuzzy(state.fuzzy)}</p>}
          {summary?.untranslated !== undefined && summary.untranslated > 0 && <p>{strings.untranslated(summary.untranslated)}</p>}
          {summary !== undefined && summary.skipped > 0 && <p>{strings.someSkipped(summary.skipped)}</p>}
          {summary?.skippedRules?.map((rule, i) => <p key={i}>{strings.skippedRule(inWindow(rule))}</p>)}
          {summary !== undefined && <RunFiles job={job} isMain={isWholeOf(job, state)} />}
          <p><a href="/translate">{strings.another}</a></p>
        </Panel>
      )}
    </>
  )
}

// A stop that came while the last batch ran left nothing undone. A run that
// gave up did, whatever its state is called.
const isWholeOf = (job: JobInfo, { summary }: ProgressState): boolean =>
  summary !== undefined && summary.stopped === undefined && summary.failed === undefined && (job.state === 'done' || job.state === 'stopped')

function Ending({ job, state, errors: said, isNews }: ResultProps) {
  const { summary, intent } = state
  const errors = summary?.failed === undefined ? said : [inWindow(summary.failed), ...said]
  const file = job.files?.[0]
  // To the choices and not to a start at once: what was chosen for this run is
  // not known here, and to go over everything again is not to be guessed.
  const again = (label: string) => file && <Button variant="primary" icon={RotateCcw} href={withQuery('/translate', { file: file.id })}>{label}</Button>
  const gone = file === undefined && <p>{strings.gone(job.title)}</p>
  // What the memory had is written into the file as a draft is.
  const hasSome = state.translated + state.fuzzy + state.fromTm > 0
  if (isWholeOf(job, state)) {
    if (summary!.pending > 0 && !hasSome) {
      return (
        <Callout tone="warn" title={strings.noneTranslated} action={again(strings.tryAgain)} isAnnounced={isNews}>
          {summary!.untranslated === undefined ? strings.noneWorked : strings.noneInMemory}
        </Callout>
      )
    }
    return <Callout tone="success" title={strings.finished} isAnnounced={isNews}>{summary!.pending === 0 ? strings.nothingToDo : strings.inFile}</Callout>
  }
  if (job.state === 'failed') {
    return (
      <Callout tone="danger" title={strings.failed} action={again(strings.tryAgain)} isAnnounced={isNews}>
        {errors.length === 0 ? <p>{strings.noReason}</p> : errors.map((error, i) => <p key={i}>{error}</p>)}
        {state.started && <p>{hasSome ? strings.kept : strings.nothingKept}</p>}
        {file ? <p>{errors.length === 0 ? strings.tryOnceMore : strings.putRight}</p> : gone}
      </Callout>
    )
  }
  if (job.state === 'lost') {
    return <Callout tone="warn" title={strings.lost} action={again(strings.again)} isAnnounced={isNews}><p>{strings.lostWhy}</p>{gone}</Callout>
  }
  // One that had to be ended by force left no summary. It was the person who
  // stopped it all the same.
  const gaveUp = summary?.stopped !== undefined && intent !== 'stop'
  return (
    <Callout tone="warn" title={gaveUp ? strings.gaveUp : strings.stopped} action={again(strings.again)} isAnnounced={isNews}>
      {gaveUp && <p>{inWindow(summary?.stopped ?? '')}</p>}
      <p>{hasSome ? strings.kept : strings.nothingKept}</p>
      {gone}
    </Callout>
  )
}
