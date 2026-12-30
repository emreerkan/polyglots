/**
 * What a glossary cell says, apart from how it was put into it. The glossary
 * check and the editor's hints both read cells through this, so the editor
 * cannot call a cell fine that the check reads in another way.
 *
 * Browser safe, as the editor's page has it in its bundle: nothing of node:*
 * and nothing of the storage.
 */

// Characters that are not on the screen and still part a word for whoever
// looks for it. Not the zero-width joiner and non-joiner, which are spelling in
// Persian and in Indian scripts, nor the two direction marks, which Arabic and
// Hebrew need beside Latin text.
const UNSEEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g

// Those that come with text from a web page. A code that is not here is left as
// it is: the whole list of HTML has two thousand names.
const NAMED: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0', shy: '\u00AD',
  hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
}
const CODE = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi

function characterOf(code: string, decimal?: string, hex?: string, name?: string): string {
  if (name !== undefined) return NAMED[name] ?? code
  const point = decimal === undefined ? parseInt(hex!, 16) : Number(decimal)
  return point === 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff) ? code : String.fromCodePoint(point)
}

/** Text with the characters that its HTML code stands for. Once: `&amp;lt;` is somebody writing about `&lt;`. */
export const withoutHtmlCode = (text: string): string => (text.includes('&') ? text.replace(CODE, characterOf) : text)

export const withoutUnseen = (text: string): string => text.replace(UNSEEN, '')

export const hasUnseen = (text: string): boolean => text.search(UNSEEN) !== -1

export const hasHtmlCode = (text: string): boolean => withoutHtmlCode(text) !== text

/** A cell as it reads on the screen. One with nothing but such characters stays, since an empty cell would be found everywhere. */
export function plainCell(cell: string): string {
  const plain = withoutUnseen(withoutHtmlCode(cell)).replace(/\s+/g, ' ').trim()
  return plain === '' ? cell : plain
}

/**
 * A wording without the notes in brackets that teams put beside it: "група
 * (таксономії)" says that this group is one of a taxonomy. A bracket that a
 * letter follows is the beginning of a word, as in "(on)lar", and what it would
 * leave is found at the end of half the words of a language.
 */
export const withoutNotes = (wording: string): string => wording.replace(/\s*(?:\([^()]*\)|（[^（）]*）)(?![\p{L}\p{M}])/gu, '').trim()
