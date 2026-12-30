import { hasHtmlCode, hasUnseen, plainCell } from '../cell.js'
import type { EditorModel, EditorRow } from './model.js'

/**
 * What may be wrong with a row and is hard to see. Apart from the problems on
 * purpose: those can hold back a save, and a row with a hint can be right. ar
 * writes "واجهة المستخدم (UI)" because it wants to.
 *
 * Only what is seldom right. A translation that is its English, a term that is
 * there twice and a missing comment were tried on ten glossaries of wp.org
 * first: they named hundreds of rows with nothing wrong with them, and a list
 * like that is not read. The six here named about 25 of 3,680.
 */
export interface Hint {
  kind: 'unseen' | 'mixed-script' | 'html-code' | 'note' | 'end-mark' | 'case-twin'
  field: 'term' | 'translation'
}

const LATIN = /\p{Script=Latin}/u
// The two with letters that look like Latin ones. A "зaпись" with a Latin a is
// found in no translation.
const LIKE_LATIN = /[\p{Script=Cyrillic}\p{Script=Greek}]/u
const hasMixedWord = (text: string): boolean => text.split(/[^\p{L}\p{M}]+/u).some((word) => LATIN.test(word) && LIKE_LATIN.test(word))

// With a space before it: "öge(ler)" is a word with two endings.
const NOTE = /(?:^|\s)\([^()]*\)|（[^（）]*）/
const BRACKET = /[(（]/
const END_MARK = /[.,:;!?…。，：；！？،؛؟]$/u

// For two cells of one glossary, so it is enough that both are folded alike:
// Turkish writes one letter as i, İ, ı and I, by whether it is a capital.
const folded = (text: string): string => text.normalize('NFC').toLowerCase().replace(/i\u0307|ı/g, 'i')

export function hintsOf(m: EditorModel): Map<number, Hint[]> {
  const out = new Map<number, Hint[]>()
  const twins = new Map<string, EditorRow[]>()
  const add = (row: EditorRow, kind: Hint['kind'], field: Hint['field']): void => {
    const list = out.get(row.id)
    if (list) list.push({ kind, field })
    else out.set(row.id, [{ kind, field }])
  }
  for (const row of m.rows) {
    if (row.deleted) continue
    for (const field of ['term', 'translation'] as const) {
      if (hasUnseen(row[field])) add(row, 'unseen', field)
      if (hasMixedWord(row[field])) add(row, 'mixed-script', field)
      if (hasHtmlCode(row[field])) add(row, 'html-code', field)
    }
    if (NOTE.test(row.translation) && !BRACKET.test(row.term)) add(row, 'note', 'translation')
    // Without the code, or &amp; would end in a mark.
    if (row.pos !== 'abbreviation' && END_MARK.test(plainCell(row.translation)) && !END_MARK.test(plainCell(row.term))) add(row, 'end-mark', 'translation')
    if (row.term === '' || row.translation === '') continue
    const key = JSON.stringify([folded(row.term), row.pos, folded(row.translation)])
    const group = twins.get(key)
    if (group) group.push(row)
    else twins.set(key, [row])
  }
  for (const group of twins.values()) {
    // The same translation to the letter is a duplicate already.
    for (const row of group) if (group.some((other) => other.translation !== row.translation)) add(row, 'case-twin', 'term')
  }
  return out
}

/** Whether there is something in the row that a person cannot see, or would have to know the character for. */
export const hasMess = (hints: Hint[]): boolean => hints.some(({ kind }) => kind === 'unseen' || kind === 'html-code')
