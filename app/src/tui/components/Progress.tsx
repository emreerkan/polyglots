import { Box, Text } from 'ink'
import { useState } from 'react'
import { formatDuration, formatFinishTime, renderBar as bar } from '../../cli/progress.js'
import { skippedRuleText } from '../../cli/summaries.js'
import { formatSummary, reduceProgress, type ProgressState } from '../../progress/translate.js'
import { useElapsed } from '../hooks/useElapsed.js'
import { openInDefaultApp } from '../open-file.js'
import type {
  TranslateEntry,
  TranslateEntryOutcome,
  TranslateEvent,
} from '../../commands/translate.js'
import type { Token } from '../../ui/tokens.js'
import { RecentEntries, recentEntries, RECENT_LIMIT, type PanelRow } from './RecentEntries.js'
import { useKeys } from '../hooks/useKeys.js'
import { Hint } from './Hint.js'

// Passed on from src/progress for the same reason as in ReviewProgress.
export { formatSummary, reduceProgress, type ProgressState }

// The TUI has a whole line to itself, so it draws the same bar wider than the
// CLI does.
const BAR_WIDTH = 20

export function renderBar(done: number, total: number): string {
  return bar(done, total, BAR_WIDTH)
}

const TRANSLATE_TONE: Record<TranslateEntryOutcome, Token> = {
  memory: 'success',
  drafted: 'accent',
  fuzzy: 'warn',
  skipped: 'error',
}

// A fuzzy entry says which side doubted it: two approved wordings in the memory
// is a choice to make, an engine draft the reviewer doubted is a check to do.
function translateRow(entry: TranslateEntry): PanelRow {
  return {
    key: entry.key,
    outcome: entry.outcome,
    tone: TRANSLATE_TONE[entry.outcome],
    msgid: entry.msgid,
    ...(entry.outcome === 'fuzzy' && entry.from ? { detail: entry.from === 'memory' ? 'memory' : 'MT' } : {}),
  }
}

export function Progress({ events }: { events: TranslateEvent[] }) {
  const state = reduceProgress(events)
  const elapsed = useElapsed(state.phase !== undefined, state.phase?.since ?? 0, state.phase?.since)
  const [opened, setOpened] = useState(false)
  // Translate writes in place, so the file to open is the one that was handed in.
  const translatedFile = state.summary?.file

  // Only once the run is over: during it the keys belong to pause, resume and
  // stop, and opening the file mid-run would show a catalogue still being
  // rewritten after every batch.
  useKeys({ translateResult: { open: translatedFile === undefined ? undefined : () => setOpened(openInDefaultApp(translatedFile)) } })

  if (!state.started) return <Text dimColor>Starting…</Text>

  const batch = state.batch ? `  batch ${state.batch.index}/${state.batch.of}` : ''
  return (
    <Box flexDirection="column">
      <Text>
        {renderBar(state.done, state.pending)} {state.done}/{state.pending}
        {batch}  fuzzy {state.fuzzy}
        {state.phase ? ` · ${state.phase.name} ${elapsed}s` : ''}
        {/* Takes the place of the remaining-time estimate, which the reducer
            drops once a stop is pending, so the line does not grow and wrap. */}
        {state.paused ? ` · paused after batch ${state.batchesDone}` : ''}
        {state.intent && state.inFlight
          ? state.intent === 'stop'
            ? ' · will stop after this batch'
            : ' · will pause after this batch'
          : ''}
        {state.remainingMs === undefined
          ? ''
          : ` · ~${formatDuration(state.remainingMs)} left, done by ${formatFinishTime(state.remainingMs)}`}
      </Text>
      <Text dimColor>
        {state.file} · {state.total} entries, {state.pending} selected, {state.fromTm} from TM
      </Text>
      {/* Until the summary, which is what the person reads at the end. */}
      {!state.summary && <RecentEntries rows={recentEntries<TranslateEntry>(events, RECENT_LIMIT).map(translateRow)} />}
      {state.warnings.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          <Text color="yellow">Warnings:</Text>
          {state.warnings.map((w, i) => (
            <Text key={i} color="yellow">
              {'  - '}
              {w}
            </Text>
          ))}
        </Box>
      )}
      {state.summary && (
        <Box flexDirection="column" marginTop={1}>
          {state.summary.failed !== undefined && (
            <>
              <Text color="red">Failed: {state.summary.failed}</Text>
              <Text color="yellow">Run it again to carry on.</Text>
            </>
          )}
          {state.summary.stopped && <Text color="red">Stopped: {state.summary.stopped}</Text>}
          <Text bold>{formatSummary(state.summary)}</Text>
          {state.summary.fixedByRules !== undefined && <Text>fixed by locale rules {state.summary.fixedByRules}</Text>}
          {(state.summary.skippedRules ?? []).map((label, i) => (
            <Text key={i} color="yellow">
              {skippedRuleText(label)}
            </Text>
          ))}
          <Text>Open {state.summary.file} in your .po editor to review.</Text>
          <Hint>o to open it</Hint>
          {opened && <Text color="green">Opening it now.</Text>}
        </Box>
      )}
    </Box>
  )
}
