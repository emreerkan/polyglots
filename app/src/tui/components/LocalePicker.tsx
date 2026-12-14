import { useRef, useState } from 'react'
import { Box, Text } from 'ink'
import type { LocaleDataCounts } from '../../locale-data.js'
import { TOKENS } from '../../ui/tokens.js'
import { localeDisplayName } from '../../wporg/locales.js'
import { useKeys } from '../hooks/useKeys.js'
import { Hint } from './Hint.js'
import { LocaleSearch } from './LocaleSearch.js'

/**
 * The delete box over the picker's list: asking with the counts read when it
 * opened, deleting, or failed with the reason. cleanup-failed is a delete
 * whose databases were emptied and whose file steps then failed: the data
 * is gone, and the box must not say it could not be deleted.
 */
export type LocaleRemoval =
  | { counts: LocaleDataCounts; phase: 'ask' | 'deleting' }
  | { counts: LocaleDataCounts; phase: 'failed' | 'cleanup-failed'; error: string }

export interface LocalePickerProps {
  current?: string
  recent: readonly string[]
  // Why a pick or a delete was refused: a run going, edits not saved, the
  // current locale. The picker stays open so the person sees it, and esc is
  // the way out.
  blocked?: string
  // Why the save failed, as the setup locale step words it.
  error?: string
  // The locale whose data was just deleted, said once under the list.
  removed?: string
  removal?: LocaleRemoval
  onPick: (id: string) => void
  onClose: () => void
  onRemove: (id: string) => void
  onRemoveYes: () => void
  onRemoveNo: () => void
}

const n = (v: number) => v.toLocaleString('en-US')
const count = (v: number, one: string, many: string) => `${n(v)} ${v === 1 ? one : many}`

/** One line per thing a delete takes, only those there are; empty when nothing is stored. */
export function removalLines(c: LocaleDataCounts): string[] {
  return [
    ...(c.glossary > 0 ? [count(c.glossary, 'glossary entry', 'glossary entries')] : []),
    ...(c.glossaryEdits > 0 ? [count(c.glossaryEdits, 'local glossary edit', 'local glossary edits')] : []),
    ...(c.tm > 0 ? [count(c.tm, 'translation memory row', 'translation memory rows')] : []),
    ...(c.rulesFile ? ['the rules file'] : []),
    ...(c.drafts > 0 ? [count(c.drafts, 'draft', 'drafts')] : []),
    ...(c.verdicts > 0 ? [count(c.verdicts, 'verdict', 'verdicts')] : []),
    ...(c.consistency > 0 ? [count(c.consistency, 'consistency cache row', 'consistency cache rows')] : []),
  ]
}

function RemovalBox({ removal, recent, onYes, onNo }: { removal: LocaleRemoval; recent: readonly string[]; onYes: () => void; onNo: () => void }) {
  const { counts, phase } = removal
  const lines = removalLines(counts)
  const id = counts.locale
  // With nothing stored, the one thing y does is take the locale out of the
  // recent list. A locale found by search and not in that list has nothing
  // for y to do, so the box offers only the way out rather than a y that
  // would report a delete of nothing.
  const empty = lines.length === 0
  const offersYes = phase === 'ask' && !(empty && !recent.includes(id))
  // Nothing answers while the delete runs: it is one synchronous call, so a
  // key pressed meanwhile is read after it, and must not land on a box that
  // has since closed or a question already answered. After a failure only
  // the way out is left; asking again is ctrl+d again, with fresh counts.
  // enter is bound with y, so it is withheld exactly when y is: in a box
  // with nothing for y to do it does nothing, rather than falling through to
  // the search under the box and changing the locale.
  useKeys({ localeDelete: { yes: offersYes ? onYes : undefined, no: phase === 'deleting' ? undefined : onNo } })
  if (phase === 'cleanup-failed') {
    return (
      <Box flexDirection="column" borderStyle="round" paddingX={1} marginTop={1}>
        <Text {...TOKENS.error.ink}>
          Deleted the data for {id}, but its file cleanup failed: {removal.error}
        </Text>
        <Hint>n/esc close</Hint>
      </Box>
    )
  }
  return (
    <Box flexDirection="column" borderStyle="round" paddingX={1} marginTop={1}>
      {empty ? (
        <Text>{recent.includes(id) ? `Nothing is stored for ${id}; y removes it from the list.` : `Nothing is stored for ${id}.`}</Text>
      ) : (
        <>
          <Text {...TOKENS.warn.ink}>
            Delete {id} · {localeDisplayName(id)}?
          </Text>
          {lines.map((line) => (
            <Text key={line}>{line}</Text>
          ))}
          <Text {...TOKENS.muted.ink}>{counts.templates ? 'Kept: run history, reply templates.' : 'Kept: run history.'}</Text>
        </>
      )}
      {phase === 'deleting' && <Text {...TOKENS.muted.ink}>Deleting…</Text>}
      {phase === 'failed' && <Text {...TOKENS.error.ink}>Could not delete {id}: {removal.error}</Text>}
      {phase === 'ask' && <Hint>{offersYes ? 'y/enter delete · n/esc keep' : 'n/esc close'}</Hint>}
      {phase === 'failed' && <Hint>n/esc close</Hint>}
    </Box>
  )
}

/** Drawn over a screen like the palette, which it borrows esc from. */
export function LocalePicker({ current, recent, blocked, error, removed, removal, onPick, onClose, onRemove, onRemoveYes, onRemoveNo }: LocalePickerProps) {
  // The id under the search's cursor as of the last render, which is what
  // the person saw when they pressed ctrl+d.
  const chosen = useRef<string | undefined>(undefined)
  // ctrl+d with nothing under the cursor would otherwise do nothing at all,
  // which reads as a key that does not work. Cleared when the search moves.
  const [noMatch, setNoMatch] = useState(false)
  const open = removal !== undefined
  useKeys({
    // esc is the box's while it is up: it keeps the data, not closes the picker.
    palette: { close: open ? undefined : onClose, move: undefined },
    localePicker: {
      remove: open
        ? undefined
        : () => {
            if (chosen.current === undefined) return setNoMatch(true)
            onRemove(chosen.current)
          },
    },
  })
  return (
    <Box flexDirection="column" borderStyle="round" paddingX={1} flexShrink={0}>
      <Text {...TOKENS.heading.ink}>Change locale</Text>
      <LocaleSearch
        initial=""
        recent={recent}
        active={!open}
        onChoose={(id) => {
          chosen.current = id
          if (id !== undefined) setNoMatch(false)
        }}
        {...(current === undefined ? {} : { current })}
        {...(error === undefined ? {} : { error })}
        onPick={onPick}
      />
      {removal && <RemovalBox removal={removal} recent={recent} onYes={onRemoveYes} onNo={onRemoveNo} />}
      {noMatch && !open && <Text {...TOKENS.warn.ink}>No locale matches to delete.</Text>}
      {blocked && <Text {...TOKENS.warn.ink}>{blocked}</Text>}
      {removed && !open && <Text {...TOKENS.muted.ink}>Deleted {removed}.</Text>}
      <Hint>type to search · ↑↓ choose · enter change · ctrl+d delete · esc close</Hint>
    </Box>
  )
}
