import type { EffectiveRow, GlossaryDiff, GlossaryRow } from '../../types.js'
import { addRow, createModel, FIELDS, setCell, type EditorModel, type EditorRow } from '../model.js'

// Changes that were not saved, made again on the glossary as it is now: after
// it has changed elsewhere (editor.ts), and when the person comes back to the
// screen in the web interface (session-host.ts). Never the whole table as it
// stood, which the server could only refuse, or which would undo what the
// others have done.

// By what the row says, and not by where it comes from: a sync can have taken
// over what was a local edit, and it is the same row to the person.
const keyOf = (row: GlossaryRow): string => JSON.stringify(FIELDS.map((field) => row[field]))

/** What was typed, for a change that is left out: this is the last time that it is seen. */
const typed = (from: GlossaryRow, to: GlossaryRow): string =>
  `${from.term} → ${FIELDS.filter((field) => from[field] !== to[field]).map((field) => to[field] || '(empty)').join(', ')}`
const asDeleted = (was: GlossaryRow): string => `${was.term} → deleted`

/** Every change by its name, where none of them can be made. */
export const namesOf = ({ added, changed, deleted }: GlossaryDiff): string[] => [
  ...changed.map(({ from, to }) => typed(from, to)),
  ...deleted.map(asDeleted),
  ...added.map((row) => `${row.term || '(empty)'} → ${row.translation || '(empty)'}`),
]

/** The sentence for the changes that were left out, or nothing. */
export const leftOut = (missed: string[], whose: string): string =>
  missed.length === 0
    ? ''
    : `${missed.length} of ${whose} ${missed.length === 1 ? 'is left out, because its term has' : 'are left out, because their terms have'} changed since: ${missed.join('; ')}.`

/** The changes on these rows, and the names of those that do not fit any more. One that is there already is neither. */
export function putBack(
  rows: Array<EffectiveRow | GlossaryRow>,
  mode: EditorModel['mode'],
  { added, changed, deleted }: GlossaryDiff,
): { model: EditorModel; missed: string[] } {
  const model = createModel(rows, mode)
  const missed: string[] = []
  // By what is in them, as an import can have deleted thousands.
  const free = new Map<string, EditorRow[]>()
  const terms = new Set(model.rows.map(({ term }) => term))
  for (const row of model.rows) {
    const alike = free.get(keyOf(row))
    if (alike) alike.push(row)
    else free.set(keyOf(row), [row])
  }
  const take = (was: GlossaryRow): EditorRow | undefined => free.get(keyOf(was))?.shift()
  const fill = (id: number, values: GlossaryRow): void => FIELDS.forEach((field) => setCell(model, id, field, values[field]))
  // All of them found before the first is changed, or a changed row could be
  // taken for another one that was like it is now.
  const toChange = changed.map(({ from, to }) => ({ row: take(from), from, to }))
  const toDelete = deleted.map((was) => ({ row: take(was), was }))
  for (const { row, from, to } of toChange) {
    // Without its row it can still be what somebody else has made of it.
    if (row === undefined && take(to) === undefined) missed.push(typed(from, to))
  }
  for (const { row, was } of toDelete) {
    if (row) row.deleted = true
    // A term that is gone was deleted by somebody else as well.
    else if (terms.has(was.term)) missed.push(asDeleted(was))
  }
  for (const { row, to } of toChange) if (row) fill(row.id, to)
  // One that is there already, by another window or by a save whose answer never
  // came, would be a duplicate and hold up every save until somebody found it.
  for (const values of added) if (take(values) === undefined) fill(addRow(model), values)
  return { model, missed }
}
