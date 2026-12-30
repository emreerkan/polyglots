import { describe, expect, it } from 'vitest'
import { hintsOf } from '../../../src/glossary/editor/hints.js'
import { blockingProblems, checkProblems, createModel, toggleDelete, visibleRows } from '../../../src/glossary/editor/model.js'

const row = (term: string, translation: string, pos = 'noun', notes = '') => ({ term, pos, translation, notes })
const kinds = (...rows: ReturnType<typeof row>[]) => {
  const m = createModel(rows, 'csv')
  const hints = hintsOf(m)
  return m.rows.map((r) => (hints.get(r.id) ?? []).map((h) => `${h.kind}:${h.field}`))
}

describe('hintsOf', () => {
  it('finds a character that nobody sees, in either cell', () => {
    expect(kinds(row('fol\u200Bder', 'klasör'), row('file', 'dos\u00ADya'), row('user', 'می\u200Cشود'))).toEqual([['unseen:term'], ['unseen:translation'], []])
  })

  it('finds letters of two alphabets in one word, and no two words of them', () => {
    expect(kinds(row('post', 'зaпись'), row('email', 'e-mail адрес'), row('web', 'Web サーバー'), row('mu', 'µs'), row('log', 'λoγ'))).toEqual([
      ['mixed-script:translation'], [], [], [], ['mixed-script:translation'],
    ])
  })

  it('finds HTML code', () => {
    expect(kinds(row('Drag &amp; drop', 'Drag-and-drop'), row('uh?', 'manipulation&nbsp;?'), row('Q & A', 'S & C'))).toEqual([['html-code:term'], ['html-code:translation'], []])
  })

  it('finds a note in the translation that the term does not have', () => {
    expect(kinds(row('term', 'група (таксономії)'), row('GMT', '标准时间（GMT）'), row('A name (AN)', 'Bir ad (BA)'), row('item', 'öge(ler)'))).toEqual([
      ['note:translation'], ['note:translation'], [], [],
    ])
  })

  it('finds a mark at the end of the translation alone', () => {
    expect(kinds(row('Posted in', 'カテゴリー:'), row('Sorry,', 'Üzgünüz,'), row('Are you sure?', '本当に？'), row('versus', 'karş.', 'abbreviation'), row('a &amp;', 'b &amp;'))).toEqual([
      ['end-mark:translation'], [], [], [], ['html-code:term', 'html-code:translation'],
    ])
  })

  it('finds two rows that differ in capitals alone', () => {
    expect(kinds(row('Link', 'Bağlantı'), row('link', 'bağlantı'), row('link', 'bağla', 'verb'), row('Content', 'İçerik'), row('content', 'içerik'))).toEqual([
      ['case-twin:term'], ['case-twin:term'], [], ['case-twin:term'], ['case-twin:term'],
    ])
    // The same translation to the letter is a duplicate, which is a problem.
    expect(kinds(row('Link', 'bağlantı'), row('link', 'bağlantı'))).toEqual([[], []])
  })

  it('says nothing of a deleted row, nor of the one that it was a twin of', () => {
    const m = createModel([row('Link', 'Bağlantı'), row('link', 'bağlantı')], 'csv')
    toggleDelete(m, 1)
    expect(hintsOf(m).size).toBe(0)
  })

  it('holds back no save, and is a filter of its own', () => {
    const m = createModel([row('term', 'група (таксономії)'), row('post', 'запис'), row('page', '')], 'csv')
    expect([...blockingProblems(m).keys()]).toEqual([3])
    expect([...checkProblems(m).shown.keys()]).toEqual([3])
    expect(visibleRows(m, { query: '', hints: true }).map((r) => r.term)).toEqual(['term'])
    expect(visibleRows(m, { query: '', problems: true }).map((r) => r.term)).toEqual(['page'])
  })
})
