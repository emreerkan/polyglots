import { selectAll, selectOne } from 'css-select'
import { DomUtils, parseDocument } from 'htmlparser2'

// The little that reading a translate.wordpress.org page needs: parse it, find
// elements by selector, take their text. cheerio did this until 1.13, over
// parser packages with high advisories that no release of it had moved past.
// An npm override would have quieted our own audit and nothing else, since npm
// ignores a dependency's overrides: everyone installing polyglots would still
// have got the old ones.
//
// htmlparser2 keeps the tree as written, where a browser would add a <tbody>
// a table left out. A selector here must not name an element the page may omit.

export type HtmlPage = ReturnType<typeof parseDocument>
// domhandler's Element, named without depending on that package for one type.
export type HtmlElement = Parameters<typeof DomUtils.getAttributeValue>[0]

export const parseHtml = (html: string): HtmlPage => parseDocument(html)

export const findAll = (selector: string, within: HtmlPage | HtmlElement): HtmlElement[] =>
  selectAll<HtmlPage | HtmlElement, HtmlElement>(selector, within)

export const findFirst = (selector: string, within: HtmlPage | HtmlElement): HtmlElement | undefined =>
  selectOne<HtmlPage | HtmlElement, HtmlElement>(selector, within) ?? undefined

export const textOf = (elements: HtmlPage | HtmlElement | HtmlElement[]): string => DomUtils.textContent(elements)
