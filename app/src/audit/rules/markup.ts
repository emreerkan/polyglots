import { PRINTF_PLACEHOLDER } from '../../draft/placeholders.js'
import type { Finding, Locale } from '../../types.js'
import { splitLocale } from '../../wporg/locales.js'

// What the html rule compares: the tags of a text, their attributes, and the
// addresses in it.
//
// It used to count tags by name, and that alone. A link to another site, an
// onclick and a <b> that is never closed all went through, and a changed link
// is the one fault that nobody sees in a list of approved strings.

const HTML_NAMES = new Set(
  (
    'a abbr address area article aside audio b base bdi bdo big blockquote body br button canvas caption center cite code col colgroup data datalist dd del ' +
    'details dfn dialog div dl dt em embed fieldset figcaption figure font footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img ' +
    'input ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p param picture pre progress q rp rt ruby s ' +
    'samp script search section select slot small source span strike strong style sub summary sup svg table tbody td template textarea tfoot th thead time title ' +
    'tr track tt u ul var video wbr'
  ).split(' '),
)
const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '))
// Those that HTML lets a page leave open.
const MAY_STAY_OPEN = new Set('p li dt dd option tr td th thead tbody tfoot'.split(' '))

// A ">" in a quoted value does not end the tag, and a quote that is never
// closed leaves no tag at all, as in a browser.
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^"'<>])*)>/g
// Not the letter of a placeholder: "<a %s>" has no attribute s.
const ATTRIBUTE = /(?<![\w%$:.-])([a-zA-Z_:][\w:.-]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g
const ADDRESSES = new Set(['href', 'src', 'action', 'formaction'])
// These run a script, or can lay an element over the whole page.
const HARMFUL = /^(?:on.+|style|srcdoc|formaction)$/
const RUNS_SCRIPT = /^\s*(?:javascript|vbscript|data):/i
// ASCII, and the letters of other alphabets, as in ru.wikipedia.org/wiki/Привет.
// The scripts named here are written on without a space after an address, or
// attach a particle to it, so a letter of theirs is more often the next word
// than a part of the address. Two addresses that differ only in such letters
// still read as one. The list holds the scripts where that is the rule. A few
// more can attach an ending, Georgian and Malayalam among them, and there the
// address and the ending are read as one: a hint too many, for the model to
// weigh. Any other character ends it, as the comma or the quote after an
// address is the locale's own, but for the joiners inside a Persian word.
//
// No "i" flag. With "u" beside it K and S fall together with the Kelvin sign
// and the long s, which the range shuts out, and it would shut out k and s too.
const RUNS_ON = ['Han', 'Hiragana', 'Katakana', 'Hangul', 'Bopomofo', 'Thai', 'Lao', 'Khmer', 'Myanmar', 'Tibetan']
const PLAIN_ADDRESS = new RegExp(
  `[Hh][Tt][Tt][Pp][Ss]?://(?:[^\\s<>"'\`\\u0080-\\u{10FFFF}]|(?![${RUNS_ON.map((script) => `\\p{Script_Extensions=${script}}`).join('')}\\uFF00-\\uFFEF])[\\p{L}\\p{M}\\p{N}]|[\\u200C\\u200D](?=\\p{L}))+`,
  'gu',
)
const SHOWN = 120

interface Tag {
  name: string
  closes: boolean
  /** Has no closing tag of its own: <br>, <Link/>. */
  alone: boolean
}

interface Parsed {
  text: string
  tags: Tag[]
}

interface Markup {
  tags: Tag[]
  attributes: Set<string>
  addresses: string[]
}

/**
 * The text with its unnumbered placeholders numbered. To move the link of
 * "<a href="%s">A</a> by %s" a translation numbers both, and its %1$s is the
 * same address as the source's first %s. Two hex digits in an address are a
 * character of it: %2F is no float.
 */
function numbered(text: string): string {
  const pattern = new RegExp(`(https?://[^\\s"'<>]*)|%%|(${PRINTF_PLACEHOLDER})`, 'g')
  let k = 0
  let mixed = false
  const number = (placeholder: string): string => {
    if (/^%\d+\$/.test(placeholder)) mixed = true
    return `%${++k}$${placeholder.slice(1)}`
  }
  const inAddress = new RegExp(`%%|%[0-9A-Fa-f]{2}|(${PRINTF_PLACEHOLDER})`, 'g')
  const out = text.replace(pattern, (all: string, address: string | undefined, placeholder: string | undefined) => {
    if (address !== undefined) return address.replace(inAddress, (part: string, inside: string | undefined) => (inside === undefined ? part : number(inside)))
    return placeholder === undefined ? all : number(placeholder)
  })
  return mixed ? text : out
}

function parse(original: string): Parsed {
  const text = numbered(original)
  const tags: Tag[] = []
  for (const [, slash, rawName = '', rest = ''] of text.matchAll(TAG)) {
    const name = rawName.toLowerCase()
    const closes = slash === '/'
    tags.push({ name, closes, alone: !closes && (VOID.has(name) || rest.trimEnd().endsWith('/')) })
  }
  return { text, tags }
}

/**
 * The names that are tags in either text. WordPress strings carry tags of their
 * own, <login>the page</login>, and words in angle brackets that are none,
 * "Enter <your name>". The first are closed somewhere and the second are not.
 */
function tagNames(...texts: Tag[][]): (name: string) => boolean {
  const own = new Set(texts.flat().filter((tag) => tag.closes || tag.alone).map((tag) => tag.name))
  return (name) => HTML_NAMES.has(name) || own.has(name)
}

function readTags(markup: Parsed, isTag: (name: string) => boolean): Markup {
  const attributes = new Set<string>()
  const addresses: string[] = []
  const plain = markup.text.replace(TAG, (all: string, slash: string, name: string, rest: string) => {
    if (!isTag(name.toLowerCase())) return all
    if (slash === '') {
      for (const [, attribute = '', value = ''] of rest.matchAll(ATTRIBUTE)) {
        const key = attribute.toLowerCase()
        attributes.add(key)
        if (ADDRESSES.has(key)) addresses.push(value.replace(/^["']|["']$/g, '').trim())
      }
    }
    return ' '
  })
  // The full stop or the bracket after an address is not part of it.
  for (const [address] of plain.matchAll(PLAIN_ADDRESS)) {
    let end = address.length
    while (end > 0 && '.,;:!?)]'.includes(address[end - 1]!)) end--
    addresses.push(address.slice(0, end))
  }
  return { tags: markup.tags.filter((tag) => isTag(tag.name)), attributes, addresses }
}

function namesWithOtherCounts(source: Tag[], target: Tag[]): string[] {
  const counts = new Map<string, number>()
  for (const { name } of source) counts.set(name, (counts.get(name) ?? 0) + 1)
  for (const { name } of target) counts.set(name, (counts.get(name) ?? 0) - 1)
  return [...counts].filter(([, n]) => n !== 0).map(([name]) => name)
}

/** The first tag that is closed out of order, or not at all. */
function misplaced(tags: Tag[]): string | undefined {
  const open: string[] = []
  const dropOptional = (until?: string): void => {
    while (open.length > 0 && open.at(-1) !== until && MAY_STAY_OPEN.has(open.at(-1)!)) open.pop()
  }
  for (const { name, closes, alone } of tags) {
    if (alone) continue
    if (!closes) {
      open.push(name)
      continue
    }
    dropOptional(name)
    if (open.at(-1) !== name) return name
    open.pop()
  }
  dropOptional()
  return open.at(-1)
}

// The same address in two spellings, or with a letter stored in two ways.
const plainForm = (address: string): string => address.normalize('NFC').replace(/&(?:amp|#0?38);/g, '&').replace(/\/$/, '')

/**
 * Whether a link goes to the same page on the locale's own site:
 * wordpress.org/plugins/ and tr.wordpress.org/plugins/. Teams do this on
 * purpose, and it was most of what this check reported on approved strings. The
 * site is named by the slug or a part of it: cn for zh-cn, br for pt-br.
 */
function isOwnPage(from: string, to: string, locale: Locale): boolean {
  const slug = splitLocale(locale).slug
  const own = [slug, ...slug.split('-')].map((name) => `https://${name}.wordpress.org`)
  const page = /^https?:\/\/(?:www\.)?wordpress\.org(?=$|[/?#])(.*)$/i.exec(from)?.[1]
  return page !== undefined && own.some((site) => to === `${site}${page}`)
}

const isSameLink = (from: string, to: string, locale: Locale): boolean =>
  from === to || from.replace(/^http:/i, 'https:') === to || isOwnPage(from, to, locale)

const cut = (value: string): string => (value.length > SHOWN ? `${value.slice(0, SHOWN)}…` : value)

function linkMessage(source: string[], target: string[], locale: Locale): string | undefined {
  const added = [...target]
  const lost = source.filter((from) => {
    // An equal one first, or a link to the locale's site could take its place.
    let at = added.findIndex((to) => plainForm(from) === plainForm(to))
    if (at === -1) at = added.findIndex((to) => isSameLink(plainForm(from), plainForm(to), locale))
    if (at !== -1) added.splice(at, 1)
    return at === -1
  })
  const list = (links: string[]): string => links.map(cut).join(', ')
  if (lost.length > 0 && added.length > 0) return `link differs from the source: ${list(added)} instead of ${list(lost)}`
  if (lost.length > 0) return `link of the source is missing: ${list(lost)}`
  return added.length > 0 ? `link is not in the source: ${list(added)}` : undefined
}

/**
 * What is wrong with the markup of a translation: one finding, the gravest.
 *
 * What breaks the page, or runs a script on it, is an error. A changed link or
 * another attribute is a suspect: a link to a page in the reader's language is
 * right, and so is an hreflang, and no rule can tell those from a wrong one.
 */
export function markupFindings(source: string, text: string, locale: Locale): Finding[] {
  if (!/[<]|https?:/i.test(source) && !/[<]|https?:/i.test(text)) return []
  const from = parse(source)
  const to = parse(text)
  const isTag = tagNames(from.tags, to.tags)
  const [before, after] = [readTags(from, isTag), readTags(to, isTag)]
  const finding = (severity: Finding['severity'], message: string): Finding[] => [{ rule: 'html', severity, message }]

  const differing = namesWithOtherCounts(before.tags, after.tags)
  if (differing.length > 0) return finding('error', `HTML tags differ from the source: ${differing.map((name) => `<${name}>`).join(', ')}`)
  // A source that is a piece of a page, "</b> and <b>", says nothing here.
  const wrong = misplaced(before.tags) === undefined ? misplaced(after.tags) : undefined
  if (wrong !== undefined) return finding('error', `HTML tags are not closed in order: <${wrong}>`)

  const script = after.addresses.find((address) => RUNS_SCRIPT.test(address) && !before.addresses.includes(address))
  if (script !== undefined) return finding('error', `link runs a script: ${cut(script)}`)
  const attributes = [...after.attributes].filter((name) => !before.attributes.has(name))
  const attributeMessage = attributes.length === 0 ? undefined : `attribute is not in the source: ${attributes.map(cut).join(', ')}`
  if (attributeMessage !== undefined && attributes.some((name) => HARMFUL.test(name))) return finding('error', attributeMessage)

  const messages = [linkMessage(before.addresses, after.addresses, locale), attributeMessage].filter((message) => message !== undefined)
  return messages.length === 0 ? [] : finding('suspect', messages.join('; '))
}
