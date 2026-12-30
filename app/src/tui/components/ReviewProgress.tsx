import { Box, Text } from 'ink'
import { useState } from 'react'
import type { ReviewEntry, ReviewEntryOutcome, ReviewEvent } from '../../types.js'
import type { Token } from '../../ui/tokens.js'
import { RecentEntries, recentEntries, RECENT_LIMIT, type PanelRow } from './RecentEntries.js'
import { buildReport, noLinkLine, noLinkReason } from '../../review/message.js'
import { fillTemplate, replyCaution, type Template } from '../../reply/templates.js'
import { copyToClipboard } from '../clipboard.js'
import { openInDefaultApp } from '../open-file.js'
import { renderBar } from './Progress.js'
import { formatDuration, formatFinishTime } from '../../cli/progress.js'
import { skippedRuleText } from '../../cli/summaries.js'
import { barDone, barTotal, reduceReviewProgress, type ReviewProgressState } from '../../progress/review.js'
import { useElapsed } from '../hooks/useElapsed.js'
import { useKeys } from '../hooks/useKeys.js'
import { Hint } from './Hint.js'

// The reducer lives in src/progress, where the web interface can reach it
// without loading Ink. Passed on from here so this screen's callers need not
// know that it moved.
export { barDone, barTotal, reduceReviewProgress, type ReviewProgressState }

const REVIEW_TONE: Record<ReviewEntryOutcome, Token> = {
  approved: 'success',
  flagged: 'warn',
  repaired: 'accent',
  unreviewed: 'error',
}

function reviewRow(entry: ReviewEntry): PanelRow {
  return {
    key: entry.key,
    outcome: entry.outcome,
    tone: REVIEW_TONE[entry.outcome],
    msgid: entry.msgid,
    ...(entry.rules ? { detail: entry.rules.join(', ') } : {}),
  }
}

function ruleBreakdown(byRule: Record<string, number>): string[] {
  return Object.entries(byRule)
    .sort(([, a], [, b]) => b - a)
    .map(([rule, n]) => `${rule} ${n}`)
}

/**
 * What a resumed run says it inherited, and what it still has to do.
 *
 * The remaining count is worked out rather than read off the batch total,
 * which is what this run started with and never goes down: ten batches in, it
 * went on claiming all twelve. A failed batch counts as done here, since it is
 * no longer this run's to attempt. And until the first batch has started there
 * is no total to subtract from, the whole rules pass on a large file, so the
 * clause is left off rather than reporting nothing left to a run with all its
 * work ahead of it.
 */
function resumeLine(state: ReviewProgressState): string {
  const judged = `Resuming: ${state.cachedEntries} already judged`
  if (state.batchesTotal === 0) return `${judged}.`
  const left = Math.max(0, state.batchesTotal - state.batchesDone)
  return `${judged}, ${left} ${left === 1 ? 'batch' : 'batches'} left.`
}

export interface ReviewProgressProps {
  events: ReviewEvent[]
  wporgUsername?: string
  // The locale's reply templates, approved first, and the requester's username
  // for {username}. Read by the screen when the run ends, not here, for the
  // same reason as wporgUsername.
  templates?: readonly Template[]
  requester?: string
}

/**
 * `wporgUsername` is threaded in as a prop rather than read from the config
 * here, so this stays a component of its inputs and the tests that render it
 * with a handful of events keep working without a config on disk.
 */
export function ReviewProgress({ events, wporgUsername = '', templates = [], requester = '' }: ReviewProgressProps) {
  const state = reduceReviewProgress(events)
  const elapsed = useElapsed(state.inFlight, state.batchIndex, state.openedAt)
  const [copied, setCopied] = useState<'yes' | 'no' | undefined>(undefined)
  const [templateIndex, setTemplateIndex] = useState(0)
  const [opened, setOpened] = useState(false)
  // Nobody asked for the review of an approved string, so there is no message
  // and no reply, and nothing is said of a template that is not there.
  const answers = state.summary !== undefined && !state.summary.approved
  const report = state.summary === undefined || !answers ? undefined : buildReport(state.summary, wporgUsername)
  const noLink = state.summary === undefined ? undefined : noLinkReason(state.summary, wporgUsername)
  // The whole reply, around the report. Unlike the report it is offered on a
  // clean run too, since "no problems, PTE approved" is exactly the reply a
  // clean run wants. Not on a run that stopped early: its unreached entries
  // have been judged by nobody, and the reply would be a verdict on them.
  const template = templates[templateIndex % Math.max(1, templates.length)]
  const reply =
    state.summary === undefined || !answers || state.summary.pending > 0 || template === undefined
      ? undefined
      : fillTemplate(template.text, {
          ...(requester === '' ? {} : { username: requester }),
          repaired: state.summary.repaired,
          flagged: state.summary.needsReview + state.summary.unreviewed,
          results: report ?? '',
        })
  // One text or the other, never both. The reply carries the requester message
  // inside it, so showing the two put the same sentence on screen twice under
  // two copy keys, and the reviewer posts the reply. Without a template, or on
  // a stopped run that gets no reply, the message is what there is to post.
  const shown = reply ?? report
  // The repaired file, which is the thing worth opening: the submission itself is
  // unchanged on disk and reviewing it again would show none of this run's work.
  const repairedFile = state.summary?.problemsFile

  // Both only once the run is over. During it the keys belong to pause, resume
  // and stop, and a c or an o that silently did nothing would still have to be
  // explained to whoever pressed it.
  useKeys({
    reviewResult: {
      open: repairedFile === undefined ? undefined : () => setOpened(openInDefaultApp(repairedFile)),
      copy: shown === undefined ? undefined : () => setCopied(copyToClipboard(shown) ? 'yes' : 'no'),
      // A copy confirmation belongs to the text it copied, so switching clears it.
      template:
        reply === undefined || templates.length < 2
          ? undefined
          : () => {
              setTemplateIndex((i) => (i + 1) % templates.length)
              setCopied(undefined)
            },
    },
  })

  if (!state.started) return <Text dimColor>Starting…</Text>

  const { summary } = state
  const breakdown = summary ? ruleBreakdown(summary.byRule) : []

  return (
    <Box flexDirection="column">
      {/* The bar already shows the completed fraction, so the text carries one
          counter: which batch is running, or how many are finished. Showing both
          reads as a contradiction (2/8 next to batch 3/8). */}
      <Text>
        {renderBar(barDone(state), barTotal(state) || 1)}{' '}
        {state.paused
          ? `paused after batch ${barDone(state)}/${barTotal(state)}`
          : state.inFlight
            ? `batch ${state.skippedBatches + state.batchIndex}/${barTotal(state)} · reviewing ${elapsed}s`
            : `${barDone(state)}/${barTotal(state)} batches`}
        {/* Said on the same line as the counter rather than below it, where a
            person watching a bar that has not moved is already looking. It
            takes the place of the remaining-time estimate, which the reducer
            drops for the same reason, so the line does not grow and wrap. */}
        {state.intent && state.inFlight
          ? state.intent === 'stop'
            ? ' · will stop after this batch'
            : ' · will pause after this batch'
          : ''}
        {state.remainingMs === undefined
          ? ''
          : ` · ~${formatDuration(state.remainingMs)} left, done by ${formatFinishTime(state.remainingMs)}`}{' '}
        · problems {state.problems}
      </Text>
      {/* Both counts, because they mean different things and one of them is
          usually zero. `wrong` is what the rules proved: an error-severity
          finding, whose verdict is settled before any model sees it. `suspect`
          is what they want a second opinion on. The four rules that fire most
          on a Turkish submission are all suspect severity, so showing only the
          first reported "0 flagged by rules" on a file where the rules had
          flagged 5,529 of 9,826 entries. */}
      <Text dimColor>
        {state.file} · {state.total} entries, {state.reviewable} reviewable · rules: {state.ruleFlagged} wrong,{' '}
        {state.suspects} suspect
        {/* Only when it settled something, so a file the memory has never seen
            does not carry a line of zeros. */}
        {state.memoryApproved + state.memoryRepaired > 0
          ? ` · memory: ${state.memoryApproved} approved, ${state.memoryRepaired} repaired`
          : state.memoryNotTrusted
            ? ' · memory: not trusted, by your locale rules'
            : ''}
      </Text>
      {/* Only when something was inherited. A cold run saying "0 already
          judged" would be noise on every first review. */}
      {state.cachedEntries > 0 && <Text color="green">{resumeLine(state)}</Text>}

      {/* Until the summary, which needs the room for the requester message. */}
      {!summary && <RecentEntries rows={recentEntries<ReviewEntry>(events, RECENT_LIMIT).map(reviewRow)} />}

      {state.markerIgnored && (
        <Text color="yellow">
          Ignoring the unfinished review in {state.markerIgnored}: it was written by an earlier version. Reviewing
          from the top.
        </Text>
      )}

      {state.failures.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          <Text color="yellow">Not reviewed:</Text>
          {state.failures.map((f, i) => (
            <Text key={i} color="yellow">
              {'  - '}
              {f}
            </Text>
          ))}
        </Box>
      )}

      {summary && (
        <Box flexDirection="column" marginTop={1}>
          <Text bold>
            Done. {summary.problems + summary.needsReview} problems, {summary.approvable} {summary.approved ? 'fine' : 'approvable'},{' '}
            {summary.skipped} not submitted
            {summary.unreviewed > 0 ? `, ${summary.unreviewed} unreviewed` : ''}.
          </Text>
          {summary.needsReview > 0 && (
            <Text color="yellow">
              {summary.needsReview} of those are unadjudicated guesses; re-run without “skip AI checks” to have them
              decided.
            </Text>
          )}
          {summary.failed !== undefined && <Text color="red">Failed: {summary.failed}</Text>}
          {summary.pending > 0 && (
            <Text color="yellow">
              {summary.failed === undefined ? 'Stopped early with' : 'It left'} {summary.pending} entries not reviewed. Run it again to carry on.
            </Text>
          )}
          {(summary.skippedRules ?? []).map((label, i) => (
            <Text key={i} color="yellow">
              {skippedRuleText(label)}
            </Text>
          ))}
          {summary.repaired > 0 && (
            <Text color="green">
              {summary.repaired} repaired, {summary.written - summary.repaired} left for you.
            </Text>
          )}
          {breakdown.length > 0 && <Text>{breakdown.join(' · ')}</Text>}
          {reply === undefined && report && (
            <Box flexDirection="column" marginTop={1}>
              <Text>
                <Text dimColor>Message for the requester · </Text>
                <Hint>c to copy</Hint>
              </Text>
              {noLink !== undefined && <Text color="yellow">{noLinkLine(noLink)}</Text>}
              <Text>{report}</Text>
              {copied === 'yes' && <Text color="green">Copied to the clipboard.</Text>}
              {copied === 'no' && (
                <Text color="yellow">Could not reach the clipboard; copy the line above by hand.</Text>
              )}
            </Box>
          )}
          {reply !== undefined && template !== undefined && (
            <Box flexDirection="column" marginTop={1}>
              {/* The template's name is the person's own text, so it sits
                  beside the Hint and is never read for keys. */}
              <Text>
                <Text dimColor>Reply · {template.name} template · </Text>
                <Hint>{`c to copy${templates.length > 1 ? ' · t for the next template' : ''}`}</Hint>
              </Text>
              {replyCaution(summary) !== undefined && <Text color="yellow">{replyCaution(summary)}</Text>}
              {noLink !== undefined && <Text color="yellow">{noLinkLine(noLink)}</Text>}
              {/* Unstyled, and copied exactly as filled: Ink may wrap it to
                  the terminal on screen, but the clipboard gets the text with
                  its own line breaks and nothing else. */}
              <Text>{reply}</Text>
              {copied === 'yes' && <Text color="green">Reply copied to the clipboard.</Text>}
              {copied === 'no' && (
                <Text color="yellow">Could not reach the clipboard; copy the reply above by hand.</Text>
              )}
            </Box>
          )}
          {/* The Requester field and the reply only appear once a template
              exists, so without this a person who never uses the CLI would
              never learn either is there. Not on a stopped run, which gets
              no reply even with templates. */}
          {answers && templates.length === 0 && summary.pending === 0 && (
            <Box marginTop={1}>
              <Text dimColor>No reply template for this locale yet. Create one in Configuration › Reply templates.</Text>
            </Box>
          )}
          {summary.problemsFile ? (
            <>
              <Text>Wrote {summary.problemsFile}.</Text>
              <Hint>o to open it in your .po editor</Hint>
              {opened && <Text color="green">Opening it now.</Text>}
            </>
          ) : (
            summary.pending === 0 && <Text color="green">{summary.approved ? 'Nothing flagged.' : 'Nothing flagged; the whole submission looks approvable.'}</Text>
          )}
        </Box>
      )}
    </Box>
  )
}
