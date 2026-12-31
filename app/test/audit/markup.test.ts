import { describe, expect, it } from 'vitest'
import { markupFindings } from '../../src/audit/rules/markup.js'

const said = (source: string, text: string, locale = 'tr') => markupFindings(source, text, locale).map((f) => `${f.severity}: ${f.message}`)
const LINK = '<a href="https://wordpress.org/">Docs</a>'

// A changed link in a list of approved strings is seen by nobody (#126).
describe('links', () => {
  it('reports an address that is another one', () => {
    expect(said(LINK, '<a href="https://evil.example/">Belgeler</a>')).toEqual([
      'suspect: link differs from the source: https://evil.example/ instead of https://wordpress.org/',
    ])
    expect(said('<img src="a.png">', '<img src="b.png">')).toEqual(['suspect: link differs from the source: b.png instead of a.png'])
    expect(said('<form action="https://a.org">x</form>', '<form action="https://b.org">x</form>')).toHaveLength(1)
  })

  it('reports one in plain text', () => {
    expect(said('Visit https://wordpress.org/ now', 'Şimdi https://evil.example/ adresine git')).toHaveLength(1)
    expect(said('Visit https://wordpress.org/ now', 'Şimdi git')).toEqual(['suspect: link of the source is missing: https://wordpress.org/'])
    expect(said('Visit us', 'Bizi ziyaret edin: https://evil.example/')).toEqual(['suspect: link is not in the source: https://evil.example/'])
  })

  it('takes a page on the own site of the locale', () => {
    expect(said('<a href="https://wordpress.org/plugins/">x</a>', '<a href="https://tr.wordpress.org/plugins/">x</a>')).toEqual([])
    expect(said('https://wordpress.org/plugins/%s/', 'https://tr.wordpress.org/plugins/%s')).toEqual([])
    expect(said(LINK, '<a href="https://cn.wordpress.org/">x</a>', 'zh-cn')).toEqual([])
    expect(said(LINK, '<a href="https://de.wordpress.org/">x</a>', 'de/formal')).toEqual([])
  })

  it('reports the site of another locale, another page, and a site that only looks like it', () => {
    expect(said(LINK, '<a href="https://de.wordpress.org/">x</a>')).toHaveLength(1)
    expect(said('https://wordpress.org/plugins/', 'https://tr.wordpress.org/themes/')).toHaveLength(1)
    expect(said(LINK, '<a href="https://tr.wordpress.org.evil.example/">x</a>')).toHaveLength(1)
    expect(said(LINK, '<a href="https://tr-wordpress.org/">x</a>')).toHaveLength(1)
  })

  it('takes the same address in another spelling', () => {
    expect(said(LINK, "<a href='https://wordpress.org'>x</a>")).toEqual([])
    expect(said('<a href="https://a.org/?a=1&b=2">x</a>', '<a href="https://a.org/?a=1&amp;b=2">x</a>')).toEqual([])
    expect(said('<a href="http://a.org/">x</a>', '<a href="https://a.org/">x</a>')).toEqual([])
    expect(said('<a href="https://a.org/">x</a>', '<a href="http://a.org/">x</a>')).toHaveLength(1)
  })

  it('takes links in another order', () => {
    expect(said('<a href="x">A</a> <a href="y">B</a>', '<a href="y">B</a> <a href="x">A</a>')).toEqual([])
  })

  it('takes placeholders that were numbered to move them', () => {
    expect(said('<a href="%s">A</a> by %s', '%2$s <a href="%1$s">A</a>')).toEqual([])
    expect(said('By %s in <a href="%s">x</a>', '<a href="%2$s">x</a> içinde %1$s')).toEqual([])
    expect(said('%s: https://a.org/%s/?q=a%2Fb', 'https://a.org/%2$s/?q=a%2Fb: %1$s')).toEqual([])
    expect(said('<a href="%1$s">%2$s</a>', '<a href="%2$s">%1$s</a>')).toHaveLength(1)
  })

  it.each([
    ['See https://a.org/, then go', '请访问https://a.org/，然后'],
    ['See https://a.org/.', 'https://a.org/を開く。'],
    ['See "https://a.org/"', '„https://a.org/“'],
    ['See (https://a.org/)', "https://a.org/'a bakın"],
    ['See `https://a.org/`', 'Bkz: https://a.org/'],
  ])('ends the address of %j where the text of %j goes on', (source, text) => {
    expect(said(source, text)).toEqual([])
  })

  // It ended at the first letter that is not ASCII, so two pages of one site
  // whose names begin with one read as the same address (#139).
  it.each([
    ['https://ru.wikipedia.org/wiki/Привет', 'https://ru.wikipedia.org/wiki/Пока'],
    ['https://el.wikipedia.org/wiki/Αθήνα', 'https://el.wikipedia.org/wiki/Πάτρα'],
    ['https://ar.wikipedia.org/wiki/مرحبا', 'https://ar.wikipedia.org/wiki/سلام'],
    ['https://de.wikipedia.org/wiki/Übung', 'https://de.wikipedia.org/wiki/Öl'],
    ['https://hi.wikipedia.org/wiki/हिन्दी', 'https://hi.wikipedia.org/wiki/भारत'],
  ])('reads the letters of %s', (address, other) => {
    expect(said(`See ${address}.`, `Bkz. ${address}`)).toEqual([])
    expect(said(`See ${address}`, `Bkz. ${other}`)).toEqual([`suspect: link differs from the source: ${other} instead of ${address}`])
  })

  // These are written on without a space, so the letter after an address is
  // more often the next word than a part of it.
  it.each(['에서 보기', 'を開く', 'ー', 'เปิด', 'បើក', 'ເປີດ', 'ဖွင့်', '打开', 'ＯＫ'])('ends an address before %s', (after) => {
    expect(said('See https://a.org/docs', `https://a.org/docs${after}`)).toEqual([])
  })

  it.each(['،', '؟', '։', '।', '…', '»', '”', '，'])('ends an address before the mark %s', (mark) => {
    expect(said('See https://a.org/docs', `https://a.org/docs${mark}`)).toEqual([])
  })

  // Persian joins the parts of a word with a character that has no width.
  it('reads past a joiner between two letters', () => {
    const at = (word: string) => `https://fa.wikipedia.org/wiki/${word}`
    expect(said(at('می\u200Cروم'), at('می\u200Cخواهم'))).toHaveLength(1)
    expect(said(at('می'), `${at('می')}\u200C`)).toEqual([])
  })

  it('takes a letter stored in two ways for the same one', () => {
    const address = 'https://fr.wikipedia.org/wiki/Été'
    expect(said(address.normalize('NFC'), address.normalize('NFD'))).toEqual([])
  })

  it('reads every ASCII letter, in either case', () => {
    const letters = 'https://a.org/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
    expect(said(letters, 'HTTPS://b.org/kK')[0]).toContain(`instead of ${letters}`)
  })

  it('takes no script for an address', () => {
    expect(said(LINK, '<a href="javascript:alert(1)">x</a>')).toEqual(['error: link runs a script: javascript:alert(1)'])
    expect(said('<a href="javascript:void(0)">x</a>', '<a href="javascript:void(0)">y</a>')).toEqual([])
  })
})

describe('tags', () => {
  const NESTING = 'error: HTML tags are not closed in order: '
  it('reports one that is not closed as in the source', () => {
    expect(said('<b>Bold</b>', '<b>Kalın<b>')).toEqual([`${NESTING}<b>`])
    expect(said('<b>Bold</b>', '</b>Kalın<b>')).toEqual([`${NESTING}<b>`])
    expect(said('<b>a</b> <i>b</i>', '<b>a <i></b>b</i>')).toEqual([`${NESTING}<b>`])
  })

  it('still names one that is lost or added', () => {
    expect(said('<b>a</b>', 'a')).toEqual(['error: HTML tags differ from the source: <b>'])
    expect(said(LINK, 'Belgeler')).toEqual(['error: HTML tags differ from the source: <a>'])
    expect(said('a', '<script>x</script>')).toEqual(['error: HTML tags differ from the source: <script>'])
    // The quote is never closed, so the browser finds no tag here.
    expect(said(LINK, '<a href="https://wordpress.org/>Belgeler</a>')).toEqual(['error: HTML tags differ from the source: <a>'])
  })

  it.each([
    ['<ul><li>a<li>b</ul>', '<ul><li>x<li>y</ul>'],
    ['<p>a<p>b', '<p>x<p>y'],
    ['a<br>b<br/>c', 'x<br/>y<br>z'],
    ['<b><i>x</i></b>', '<i><b>x</b></i>'],
    ['A</b> x <b>B', 'x</b> A <b>y'],
    ['<login>the page</login>', '<login>sayfa</login>'],
    ['Read <Link/> now', 'Şimdi <Link/> oku'],
    ['<a%s>x</a>', '<a%s>y</a>'],
  ])('takes %j as %j', (source, text) => {
    expect(said(source, text)).toEqual([])
  })

  it('takes words in angle brackets for text', () => {
    expect(said('Enter <your name>', '<adınız> girin')).toEqual([])
    expect(said('<login>the page</login>', '<login>sayfa<login>')).toHaveLength(1)
  })
})

describe('attributes', () => {
  it('reports one that the source does not have', () => {
    expect(said(LINK, '<a href="https://wordpress.org/" target="_blank">x</a>')).toEqual(['suspect: attribute is not in the source: target'])
  })

  it('takes one that runs a script or hides the page for an error', () => {
    expect(said(LINK, '<a href="https://wordpress.org/" onclick="x()">x</a>')).toEqual(['error: attribute is not in the source: onclick'])
    expect(said(LINK, '<a href="https://wordpress.org/" STYLE="position:fixed">x</a>')).toEqual(['error: attribute is not in the source: style'])
  })

  it('takes what a translator changes in one', () => {
    expect(said('<a href="x" title="Go there">A</a>', '<a title="style > on" href="x">A</a>')).toEqual([])
    expect(said('<a %s>A</a> %s', '%2$s <a %1$s>A</a>')).toEqual([])
  })

  it('names a changed link and an attribute together', () => {
    expect(said(LINK, '<a href="https://b.org/" rel="nofollow">x</a>')).toEqual([
      'suspect: link differs from the source: https://b.org/ instead of https://wordpress.org/; attribute is not in the source: rel',
    ])
  })
})

it('stays quick on a text made to be slow', () => {
  for (const text of ['<a "'.repeat(10_000), "<a href='x".repeat(5_000), '<b>'.repeat(20_000), 'https://'.repeat(10_000), '<a b '.repeat(10_000), `https://a.org/${'.'.repeat(50_000)}x`]) {
    const began = performance.now()
    markupFindings('<b>x</b>', text, 'tr')
    expect(performance.now() - began).toBeLessThan(1000)
  }
})
