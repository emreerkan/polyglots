import { describe, expect, it } from 'vitest'
import { hasHtmlCode, hasUnseen, plainCell, withoutNotes } from '../../src/glossary/cell.js'

describe('plainCell', () => {
  it('has the characters that HTML code stands for', () => {
    expect(plainCell('Drag &amp; drop')).toBe('Drag & drop')
    expect(plainCell('Une fausse manipulation&nbsp;?')).toBe('Une fausse manipulation ?')
    expect(plainCell('a&#8230;b &#x41; &quot;c&quot;')).toBe('a…b A "c"')
  })

  it('reads it once, and leaves what is no code', () => {
    expect(plainCell('&amp;lt;')).toBe('&lt;')
    for (const text of ['Q&A; more', 'a & b;', '&unknown;', '&#99999999;', '&#0;', '&#xD800;']) expect(plainCell(text)).toBe(text)
  })

  it('leaves a cell alone that would be empty', () => {
    expect(plainCell('&nbsp;')).toBe('&nbsp;')
    expect(plainCell('\u200B')).toBe('\u200B')
  })
})

describe('what is wrong with a cell', () => {
  it('is said of nothing but that', () => {
    expect(['a\u200Bb', 'a\u00ADb', '\u202Eab'].map(hasUnseen)).toEqual([true, true, true])
    expect(['ab', 'می\u200Cشود', 'क्\u200Dष', 'a\u200Eb'].map(hasUnseen)).toEqual([false, false, false, false])
    expect(['a &amp; b', 'x&#39;s'].map(hasHtmlCode)).toEqual([true, true])
    expect(['a & b', 'Q&A; more'].map(hasHtmlCode)).toEqual([false, false])
  })
})

describe('withoutNotes', () => {
  it('takes the notes out, wherever they are', () => {
    expect(withoutNotes('група (таксономії)')).toBe('група')
    expect(withoutNotes('标准时间（GMT）')).toBe('标准时间')
    expect(withoutNotes('one (a) two (b)')).toBe('one two')
    expect(withoutNotes('öge(ler)')).toBe('öge')
    expect(withoutNotes('(on)lar')).toBe('(on)lar')
    expect(withoutNotes('open (never closed')).toBe('open (never closed')
  })
})
