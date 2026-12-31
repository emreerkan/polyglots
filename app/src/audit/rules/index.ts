import type { AuditEntry, Finding, GlossaryEntry, GlossaryMatchRow, Locale } from '../../types.js'
import { controlFindings, controlSpec } from '../control.js'
import { invisibleFindings } from '../invisible.js'
import { URL_ONLY } from '../../lint/rules.js'
import { localeDisplayName } from '../../wporg/locales.js'
import { customFindings, skipFinding } from '../../rules/custom.js'
import { loadLocaleRules } from '../../rules/load.js'
import { CUSTOM_RULE } from '../../rules/names.js'
import { runRegexOps, skippedFor, type RegexOp } from '../../rules/sandbox.js'
import type { CustomPattern, DateTimeRules, SentenceEndRules } from '../../rules/schema.js'
import { dateFormatProblems, isDateFormat } from './date-format.js'
import { markupFindings } from './markup.js'
import { nameOrderProblem, type NameRules } from './name-order.js'
import { plainCell, withoutHtmlCode, withoutNotes, withoutUnseen } from '../../glossary/cell.js'
import { withoutPointing } from './pointing.js'
import { BRACE_PLACEHOLDER, missingPlaceholders, movedPlaceholders, placeholderKeys, placeholdersIn, singlePercentAdded } from '../../draft/placeholders.js'
import type { PluralDistribution } from '../../po/plural-forms.js'
import {
  acronymStem,
  capitalizedWords,
  comparable,
  isAcronym,
  isTitleCase,
  isUpperFirst,
  lower,
  lowerSource,
  scan,
  strip,
  words,
  type Word,
} from './text.js'
import { properNounsFor, type ProperNouns } from './proper-nouns.js'
import { profileFor, type RuleProfile } from './profiles.js'

function languageName(locale: Locale): string {
  return localeDisplayName(locale)
}

export interface RuleContext {
  locale: Locale
  nplurals: number
  glossary: GlossaryEntry[]
  brands: Set<string>
  properNouns: ProperNouns
  profile: RuleProfile
  namePhrases: string[][]
  // Each wording this file has for a source, with the contexts it stands
  // under, '' for an entry that has none.
  translationsByMsgid: Map<string, Map<string, Set<string>>>
  // Every wording the translation memory holds for a source, keyed by tmKey.
  // Resolved by the caller because the rules read no database. Absent when
  // the caller did not look, which is not the same as the memory being empty.
  tm?: Map<string, readonly string[]>
  // The keys in tm whose every row is long text (readmes, release notes).
  // Their wordings were chosen for prose, so a submission that differs is no
  // conflict, though matching one still counts as agreement.
  tmWeak?: ReadonlySet<string>
  // Mistakes and patterns from the locale's rules file. Resolved once here
  // rather than read per entry; absent when the locale has no file.
  customPatterns?: readonly CustomPattern[]
  // How the locale ends a sentence, from the same file and compiled here for
  // the same reason. Absent when the file says nothing about it, which leaves
  // the generic Unicode check alone.
  sentenceEnd?: CompiledSentenceEnd
  // The locale's clock, date order and usual formats, from the same file.
  // Absent leaves the date-format rule to its universal checks.
  dateTime?: DateTimeRules
  // The order the locale writes names in, from the same file. Absent keeps the
  // name-order rule quiet.
  names?: NameRules
  // Other forms of a glossary wording that count as using it, from the same
  // file and compiled here. Absent when the file lists none.
  glossaryForms?: GlossaryForms
  // How the catalogue's plural formula spreads the numbers over the forms.
  // Absent when the caller had no formula to read.
  pluralDistribution?: PluralDistribution
}

export interface BuildRuleContextOptions {
  locale: Locale
  glossary: GlossaryEntry[]
  nplurals: number
  entries: AuditEntry[]
  // Names the locale keeps hitting that no built-in list can cover: places,
  // people, institutions, historical events. Entries may be multi-word.
  properNouns?: string[]
  tm?: Map<string, readonly string[]>
  tmWeak?: ReadonlySet<string>
  pluralDistribution?: PluralDistribution
}

const DEFAULT_BRANDS = [
  'WordPress',
  'WooCommerce',
  'Jetpack',
  'Gutenberg',
  'Akismet',
  'Elementor',
  'Yoast',
  'Google',
  'Analytics',
  'Facebook',
  'Instagram',
  'YouTube',
  'Twitter',
  'LinkedIn',
  'PayPal',
  'Stripe',
  'Mailchimp',
  'GitHub',
  'reCAPTCHA',
]
const KNOWN_BRANDS = new Set(DEFAULT_BRANDS.map(lowerSource))

export function buildRuleContext(opts: BuildRuleContextOptions): RuleContext {
  const file = loadLocaleRules(opts.locale)
  const customPatterns = file?.patterns
  const sentenceEnd = compileSentenceEnd(file?.sentenceEnd)
  const glossaryForms = compileGlossaryForms(file?.glossaryForms, opts.locale)
  const brands = new Set(DEFAULT_BRANDS.map((b) => lower(b, opts.locale)))
  const localeNouns = properNounsFor(opts.locale)
  // The rules file's list holds single words and names of several words in
  // one list, because that is how a person thinks of them. A single word keeps
  // the stem match below, so Türkiye covers Türkiye'de; a longer name is matched
  // as a phrase, so Türk Dil Kurumu is excused without excusing Dil wherever it
  // stands. opts.properNouns is the same kind of list from callers that pass one.
  const isPhrase = (name: string) => words(name).length > 1
  const namePhrases = [...(opts.properNouns ?? []), ...localeNouns.always.filter(isPhrase)]
    .map((name) => words(name).map((w) => lower(w, opts.locale)))
    .filter((phrase) => phrase.length > 0)
  const properNouns: ProperNouns = {
    always: localeNouns.always.filter((n) => !isPhrase(n)).map((n) => lower(n, opts.locale)),
    dateOnly: localeNouns.dateOnly.map((n) => lower(n, opts.locale)),
  }
  const translationsByMsgid: RuleContext['translationsByMsgid'] = new Map()

  for (const entry of opts.entries) {
    // A capital in the middle of a sentence-case source is a proper noun, so it is
    // legitimate in the translation too. Title Case sources carry no such signal,
    // which is exactly where DEFAULT_BRANDS has to do the work.
    //
    // Weak evidence, as UI copy capitalises ordinary nouns freely, and good
    // enough here: `brands` only excuses a capital in a translation, and losing
    // `Philadelphia` or `Lorem` from it makes title-case flag an address and a
    // placeholder. The apostrophe rule reports instead of excusing, so it does
    // not read this set; see namesIn.
    if (!isTitleCase(entry.msgid, opts.locale, () => false)) {
      for (const word of words(entry.msgid).slice(1)) {
        if (isUpperFirst(word, opts.locale) && !isAcronym(word, opts.locale)) {
          brands.add(lower(word, opts.locale))
        }
      }
    }
    // Normalised, or two encodings of one translation count as two wordings.
    const text = entry.msgstr.filter(Boolean).join('\0').normalize('NFC')
    if (!text) continue
    const wordings = translationsByMsgid.get(entry.msgid) ?? new Map<string, Set<string>>()
    wordings.set(text, (wordings.get(text) ?? new Set<string>()).add(entry.msgctxt ?? ''))
    translationsByMsgid.set(entry.msgid, wordings)
  }

  return {
    locale: opts.locale,
    nplurals: opts.nplurals,
    glossary: opts.glossary,
    brands,
    properNouns,
    profile: profileFor(opts.locale),
    namePhrases,
    ...(opts.tm ? { tm: opts.tm } : {}),
    ...(opts.tmWeak ? { tmWeak: opts.tmWeak } : {}),
    translationsByMsgid,
    ...(customPatterns && customPatterns.length > 0 ? { customPatterns } : {}),
    ...(sentenceEnd ? { sentenceEnd } : {}),
    ...(file?.dateTime ? { dateTime: file.dateTime } : {}),
    ...(file?.names ? { names: file.names } : {}),
    ...(glossaryForms ? { glossaryForms } : {}),
    ...(opts.pluralDistribution ? { pluralDistribution: opts.pluralDistribution } : {}),
  }
}

// The file's sources were already compiled with the same flag when it was
// loaded, so this cannot throw on a file that passed the schema.
function compileSentenceEnd(rules: SentenceEndRules | undefined): CompiledSentenceEnd | undefined {
  if (!rules) return undefined
  return {
    answers: (rules.answers ?? []).map((a) => ({
      text: new RegExp(a.text, 'u'),
      ...(a.source === undefined ? {} : { source: new RegExp(a.source, 'u') }),
    })),
    unmarked: rules.unmarked === true,
    ...(rules.notEnding === undefined ? {} : { notEnding: new RegExp(rules.notEnding, 'u') }),
  }
}

type Rule = (entry: AuditEntry, ctx: RuleContext) => Finding[]

const HTML_TAG = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g
// Ends at the same characters as the addresses in lint's rules.
const WEB_ADDRESS = /https?:\/\/[^\s"'<>]*/gi
// The element with what is in it, unlike HTML_TAG: what it holds is typed as is.
const CODE_ELEMENT = /<code\b[^>]*>[\s\S]*?<\/code>/gi
const NAMED_PLACEHOLDER = new RegExp(BRACE_PLACEHOLDER, 'g')
// Closed right after a character, as it is opened right before one: in the
// quotes of old Unix texts, `this' and `that', the second backtick opens.
const BACKTICKS = /`[^\s`](?:[^`\n]*[^\s`])?`/g
// An underscore between two letters or digits. One at the ends alone is
// emphasis: _this_ is a word to translate.
const UNDERSCORED = /(?<![\p{L}\p{N}_-])[\p{L}\p{N}_-]*[\p{L}\p{N}]_+[\p{L}\p{N}][\p{L}\p{N}_-]*/gu
/**
 * Names that a translation keeps, though they are made of words a glossary has:
 * the Open Graph protocol and the headers of HTTP.
 *
 * A list and not a rule by their form, "words with capitals and a hyphen": that
 * is the form of Add-On and Bug-Fix as well, and those are to be translated.
 * After X- it takes two more words, or X-Axis and X-Large would be headers. With
 * their capitals only, so a "content type" typed with a hyphen is still looked
 * at.
 */
const KEPT_NAMES = new RegExp(
  `(?<![\\p{L}\\p{N}-])(?:${[
    'Open Graph',
    'X-(?:Pingback|Sendfile)',
    'X(?:-[\\p{L}\\p{N}]+){2,}',
    'Accept-(?:Charset|Encoding|Language|Ranges)',
    'Access-Control(?:-[A-Z][a-z]+)+',
    'Cache-Control',
    'Content-(?:Disposition|Encoding|Language|Length|Range|Type)',
    'Content-Security-Policy(?:-Report-Only)?',
    'Cross-Origin(?:-[A-Z][a-z]+)+',
    'If-(?:Match|Modified-Since|None-Match|Range|Unmodified-Since)',
    'Last-Modified',
    '(?:Permissions|Referrer)-Policy',
    'Set-Cookie',
    'Strict-Transport-Security',
    'Transfer-Encoding',
    'User-Agent',
  ].join('|')})(?![\\p{L}\\p{N}-])`,
  'gu',
)

interface PlaceholderCheck {
  // Its place in msgstr.
  form: number
  text: string
  // The wording whose every placeholder the form must carry.
  source: string
  // A placeholder only this one has is no addition either: the singular,
  // formatted with the same arguments as the plural.
  alsoFrom?: string
  // The formula sends this form a single number, which it may say in words
  // in place of its placeholder.
  mayOmit: boolean
}

/**
 * Whether what a form for a single number left out is that number.
 *
 * gettext lets such a form drop any placeholder; this lets it drop one. Saying
 * the number in words loses one argument, the number, and a form that also
 * lost the name in "%s has %d items" has lost something no formula excuses.
 * Occurrences are counted, so a form that drops both %d of "%d items and %d
 * selected" has lost two.
 *
 * When the plural formats a number (%d, %u, %f and the other numeric
 * conversions), the number is one of those, so a form that keeps them and drops
 * a %s has dropped a name or a title instead. Core passes many counts through
 * number_format_i18n as %s, so with no numeric conversion in the plural any one
 * placeholder may go.
 *
 * A placeholder without a position takes the next argument in order, so only
 * the last of those can go: dropping the %d of "%d items in %s" leaves %s
 * printing the number. Nor can it go when the source writes another one the
 * same way and the form keeps a bare copy: in "%d items and %d selected" a
 * form's bare %d does not say which one it is, and it prints argument 1. A
 * form that writes %1$d or %2$d says which. Positioned ones (%1$d) can go
 * wherever they stand.
 *
 * What it cannot tell apart: two positioned numbers of the same kind, as in
 * "Sold %1$d items in the last %2$d days". Either one may go there.
 */
function spellsOutTheNumber(source: string, text: string): boolean {
  // Read as missingPlaceholders reads them, so an all-unnumbered source's %s is
  // the %1$s a form numbers it as.
  const keys = placeholderKeys(source)
  const written = keys.map(({ key }) => key)
  const kept = placeholderKeys(text).map(({ key }) => key)
  const lost = written.filter((placeholder) => {
    const at = kept.indexOf(placeholder)
    if (at === -1) return true
    kept.splice(at, 1)
    return false
  })
  if (lost.length !== 1) return false
  const gone = lost[0]!
  const { shown } = keys.find(({ key }) => key === gone)!
  const unnumbered = shown.startsWith('%') && !/^%\d+\$/.test(shown)
  const copies = keys.filter((ph) => ph.shown === shown).length
  if (unnumbered && copies > 1 && placeholdersIn(text).includes(shown)) return false
  const isNumber = (placeholder: string) => placeholder.startsWith('%') && /[bdeEfFgGouxX]$/.test(placeholder)
  if (!isNumber(gone) && written.some(isNumber)) return false
  const inOrder = written.filter((placeholder) => placeholder.startsWith('%') && !/^%\d+\$/.test(placeholder))
  return !inOrder.includes(gone) || inOrder.at(-1) === gone
}

/**
 * Which source each filled form answers to.
 *
 * With the catalogue's formula, the way msgfmt reads it: every form against
 * msgid_plural, the wording that covers every number, and a form the formula
 * uses for one number alone free to say that number in words. The position of a
 * form says nothing about its numbers. Russian msgstr[0] serves 21 and 31 as
 * well as one, and Japanese has a single form for every number, so reading
 * msgstr[0] as the English singular passed a Russian form that would print
 * "one file" for 21 files, and reported the %d a Japanese form needs as an
 * addition. Arabic says zero, one and two in words, and each of those forms was
 * an error the model could not clear.
 *
 * Without a formula nothing says which numbers a form serves, and msgstr[0] is
 * read as the singular, as it always was.
 */
function placeholderChecks(entry: AuditEntry, ctx: RuleContext): PlaceholderCheck[] {
  const plural = entry.msgidPlural
  const distribution = ctx.pluralDistribution
  if (plural && distribution) {
    const { singleNumber, upToOne } = distribution
    return entry.msgstr.flatMap((text, form) =>
      text ? [{ form, text, source: plural, alsoFrom: entry.msgid, mayOmit: singleNumber.has(form) || upToOne.has(form) }] : [],
    )
  }
  const sources = plural ? [entry.msgid, plural] : [entry.msgid]
  return entry.msgstr.flatMap((text, form) =>
    text ? [{ form, text, source: sources[Math.min(form, sources.length - 1)]!, mayOmit: false }] : [],
  )
}

/**
 * What translate.wordpress.org will say about a plural entry this rule accepts.
 *
 * GlotPress compares the form that serves 1 with the singular and every other
 * form with the plural, or every form with the plural when the language has only
 * one (GP_Translation_Warnings::check), and lets no form drop a placeholder. So
 * it warns on forms gettext's reading accepts: the Arabic forms for zero, one
 * and two that say their number in words, or a Russian msgstr[0] that keeps the
 * %d it needs for 21. Calling those errors would reject correct translations
 * and have the model write the %d back; passing them without a word would have
 * the model judge them without knowing translate.wordpress.org disagrees. They
 * are a suspect: the model weighs the warning and may clear it like any other,
 * and under --no-ai the entry is listed for a person to look at.
 *
 * The placeholders are read with this tool's pattern, not GlotPress's, which
 * skips widths and flags such as %5d; on those rare shapes the warning named
 * here is this tool's reading of what GlotPress compares.
 */
function glotpressWarning(entry: AuditEntry, plural: string, ctx: RuleContext, formForOne: number): Finding | undefined {
  for (const [form, text] of entry.msgstr.entries()) {
    if (!text) continue
    const source = ctx.nplurals > 1 && form === formForOne ? entry.msgid : plural
    const differ = [...new Set([...missingPlaceholders(source, text), ...missingPlaceholders(text, source)])]
    if (differ.length === 0) continue
    return {
      rule: 'placeholder',
      severity: 'suspect',
      message: `translate.wordpress.org warns about placeholder(s) ${differ.join(', ')} in msgstr[${form}], though the form is right for the numbers its plural formula serves`,
    }
  }
  return undefined
}

/**
 * Every placeholder problem of the entry, one finding for each.
 *
 * It used to report the first alone. A model told of msgstr[0] repaired that,
 * its fix was refused for msgstr[2], and nobody had been told of either the
 * second problem or the form to look in. So an entry with several forms names
 * them, and forms with the same problem share a finding: six Arabic forms that
 * all lost the %d are one mistake, not six lines saying so.
 */
const placeholder: Rule = (entry, ctx) => {
  const problems = new Map<string, number[]>()

  for (const { form, text, source, alsoFrom, mayOmit } of placeholderChecks(entry, ctx)) {
    const report = (message: string): void => {
      problems.set(message, [...(problems.get(message) ?? []), form])
    }
    if (singlePercentAdded(source, text)) {
      report('translation has a single % where the code fills in placeholders; write %% for a percent sign')
    }
    const moved = movedPlaceholders(source, text)
    if (moved) {
      const numbered = moved.map((ph, k) => `%${k + 1}$${ph.slice(1)}`)
      report(`translation moves ${moved.join(', ')} out of the order the code fills them in; number them (${numbered.join(', ')}) to move them`)
      continue
    }
    const lost = missingPlaceholders(source, text)
    const missing = mayOmit && spellsOutTheNumber(source, text) ? [] : lost
    const beyondSingular = alsoFrom === undefined ? undefined : missingPlaceholders(text, alsoFrom)
    const added = missingPlaceholders(text, source).filter((ph) => beyondSingular?.includes(ph) ?? true)
    if (missing.length > 0) report(`translation is missing placeholder(s) ${missing.join(', ')}`)
    // The %s left of "%d items in %s" takes the first argument, so it counts as
    // a lost %s and as a new one, and a second {a} in the place of {b} is one
    // mistake as well. The line for the lost one says it; a second line would
    // tell the model that the source has no such placeholder.
    const spelled = missing.length > 0 ? placeholdersIn(source) : []
    const isNew = added.filter((ph) => !spelled.includes(ph))
    if (isNew.length > 0) report(`translation adds placeholder(s) ${isNew.join(', ')} the source does not have`)
  }
  const where = (forms: number[]) => (entry.msgstr.length > 1 ? `${forms.map((form) => `msgstr[${form}]`).join(', ')}: ` : '')
  const findings = [...problems].map(([message, forms]): Finding => ({
    rule: 'placeholder',
    severity: 'error',
    message: `${where(forms)}${message}`,
  }))
  const distribution = ctx.pluralDistribution
  if (findings.length === 0 && entry.msgidPlural && distribution) {
    const warning = glotpressWarning(entry, entry.msgidPlural, ctx, distribution.formForOne)
    if (warning) findings.push(warning)
  }
  return findings
}

const html: Rule = (entry, ctx) => {
  const text = entry.msgstr.find(Boolean)
  return text ? markupFindings(entry.msgid, text, ctx.locale) : []
}

const pluralCount: Rule = (entry, ctx) => {
  if (entry.msgidPlural === undefined) return []
  if (entry.msgstr.every((s) => s === '')) return []
  const filled = entry.msgstr.filter((s) => s !== '').length
  if (filled === ctx.nplurals) return []
  return [
    {
      rule: 'plural-count',
      severity: 'error',
      message: `expected ${ctx.nplurals} plural form(s), found ${filled}`,
    },
  ]
}

// Any form may have the edges of either source. repairMechanically gives them
// all one source's, and asking for the other's afterwards would be an error
// nobody can clear.
const whitespace: Rule = (entry) => {
  const edges = (v: string) => `${/^\s*/.exec(v)![0]}\0${/\s*$/.exec(v)![0]}`
  const expected = [entry.msgid, ...(entry.msgidPlural === undefined ? [] : [entry.msgidPlural])].map(edges)
  if (entry.msgstr.filter(Boolean).every((text) => expected.includes(edges(text)))) return []
  return [
    {
      rule: 'whitespace',
      severity: 'error',
      message: 'leading or trailing whitespace differs from the source',
    },
  ]
}

const untranslated: Rule = (entry) => {
  const text = entry.msgstr.find((form) => form !== '' && (form === entry.msgid || form === entry.msgidPlural))
  if (!text) return []
  // Keeping an address is often right, but some sites have a page per language,
  // and only a person can tell. So it is still reported, with what to look for:
  // "identical to the source" reads as a mistake and names nothing to check.
  if (URL_ONLY.test(text.trim())) {
    return [
      { rule: 'untranslated', severity: 'suspect', message: 'same address as the source; check if the site has a page in your language' },
    ]
  }
  return [{ rule: 'untranslated', severity: 'suspect', message: 'translation is identical to the source' }]
}

/**
 * A `.po` line quotes its string, so a quote inside it is written `\"` in the
 * file and is a plain quote in the string. A translation that carries the
 * file's spelling instead renders the backslash, and one that drops an escape
 * the source genuinely has loses the character the string is about.
 *
 * Counted rather than matched position by position: a translation reorders
 * words, so where the quotes sit says nothing, but how many of them are escaped
 * has to agree with the source.
 */
const escaped = (value: string): number => (value.match(/\\"/g) ?? []).length

// Either source's count will do for any form, as with the edges above.
const escaping: Rule = (entry) => {
  const source = escaped(entry.msgid)
  const expected = [source, ...(entry.msgidPlural === undefined ? [] : [escaped(entry.msgidPlural)])]
  const wrong = entry.msgstr.find((form) => form !== '' && !expected.includes(escaped(form)))
  if (wrong === undefined) return []
  const target = escaped(wrong)
  return [
    {
      rule: 'escaping',
      severity: 'error',
      message:
        source === 0
          ? 'escapes a quote the source spells plainly, so the backslash would be shown'
          : `the source escapes ${source} quote${source === 1 ? '' : 's'} and the translation ${target}`,
    },
  ]
}

const TRAILING = /([:…]|\.\.\.)\s*$/

/**
 * Whether a string ends a sentence, rather than which mark it ends with.
 *
 * Measured over 69,229 approved strings: 326 lose or invent a final stop,
 * which is worth reporting, while 27 more trade an exclamation mark for a full
 * stop. That trade is the locale's own convention ("deleted successfully!" is
 * approved as "başarıyla silindi."), so comparing the marks themselves would
 * report a house style as an error.
 *
 * Any mark Unicode calls a sentence terminator counts, not only ".!?": the
 * danda (।) ends a Hindi or Bengali sentence, 。 a Japanese or Chinese one, ؟ an
 * Arabic question. A Latin-only class reported every correct translation in
 * those scripts as a dropped stop. The property leaves out the ellipsis and the
 * colon, which TRAILING handles, and the semicolon.
 */
const ENDS_SENTENCE = /\p{Sentence_Terminal}\s*$/u
const endsSentence = (value: string): boolean => !TRAILING.test(value) && ENDS_SENTENCE.test(value)

const punctuation: Rule = (entry) => {
  const text = entry.msgstr.find(Boolean)
  if (!text) return []
  const source = TRAILING.exec(entry.msgid)?.[1]
  const target = TRAILING.exec(text)?.[1]
  const norm = (v?: string) => (v === '...' ? '…' : v)
  if (norm(source) === norm(target)) return []
  return [
    {
      rule: 'punctuation',
      severity: 'suspect',
      message: source
        ? `source ends with "${source}" but the translation does not`
        : `translation ends with "${target}" but the source does not`,
    },
  ]
}

/**
 * How a language ends a sentence where the Unicode property above cannot say.
 * It used to be a table here, keyed by language; it now comes from the
 * locale's rules file (sentenceEnd), compiled once in buildRuleContext, so a
 * team can state its own convention without a polyglots release. The values
 * that were in the table live in the polyglots-data files for el, bo, dzo and
 * th. A rules file is per locale, so unlike the table a formal or regional set
 * does not inherit its language's convention; none of those four has one.
 *
 * Each case is narrower than an extra mark, because a mark added to the class
 * would count in both directions and in every context. Measured over approved
 * wp/dev and wp/dev/admin before the table existed: 246 Greek, 2,331 Tibetan,
 * 350 Dzongkha and 2,975 Thai translations were reported as dropped stops,
 * and nearly all of them were correct.
 *
 * - `answers` ends a sentence only as the reply to a source that ends one.
 *   Counted the other way it would be read as a sentence the translation
 *   invented, on strings that are no such thing: Tibetan closes a phrase with
 *   the shad too, and counting it both ways reported 2,357 Tibetan and 863
 *   Dzongkha labels, weekday names among them, as invented sentences. A bare
 *   ཀ or ག implies the shad (Unicode's notes on Tibetan line breaking) and may
 *   carry a tsheg, which many keyboards type for the space bar; four approved
 *   translations end that way. An
 *   answer's `source`, when given, must match the source as well, which is
 *   how Greek pairs its semicolon with the source's question rather than with
 *   an HTML entity or a line of untranslated code.
 * - `unmarked` says the language writes no final mark, so a translation
 *   without one has dropped nothing. Thai ends a sentence with a space.
 * - `notEnding` is a final mark that looks like a stop and is not one: Thai
 *   uses the full stop only to abbreviate a month, a weekday, or น. after a
 *   time.
 */
export interface CompiledSentenceEnd {
  answers: { text: RegExp; source?: RegExp }[]
  unmarked: boolean
  notEnding?: RegExp
}

// Single letters each closed by a dot, as in a.m., π.μ. or the Lao month ທ.ວ.,
// are an abbreviation in any script, so their last dot invents no sentence.
// Only the letter-dot pairs count: a whole word before the stop is a sentence,
// and Lao, unlike Thai, ends one that way. Measured over approved wp/dev and
// wp/dev/admin, this cleared 12 Lao, 4 German and 2 Greek translations and
// nothing the check should have reported.
const DOTTED_ABBREVIATION = /(?:^|[\s(])(?:\p{L}\p{M}*\.){2,}\s*$/u

/**
 * The file's sentenceEnd regexes over one entry, in the sandbox, in one call.
 *
 * They come from a rules file like any pattern, so they run where a runaway
 * one can be stopped. Each id carries the regex's source as well as its place,
 * because the sandbox remembers a skipped id for the whole process and a TUI
 * session can review a Greek file after a Thai one. All of them run, even an
 * answer the source does not ask for: one call costs less than the second
 * call laziness would need, and these are a handful of short patterns.
 */
function sentenceEndOf(style: CompiledSentenceEnd, msgid: string, text: string): { notEnding: boolean; answers: boolean; skipped: Finding[] } {
  const ops: RegexOp[] = []
  const labels = new Map<string, string>()
  const add = (path: string, re: RegExp, against: string) => {
    const id = `sentenceEnd:${path.replaceAll('.', ':')}\u0000${re.source}`
    labels.set(id, `sentenceEnd.${path}`)
    ops.push({ kind: 'exec', id, source: re.source, flags: re.flags, text: against })
    return id
  }
  const notEnding = style.notEnding ? add('notEnding', style.notEnding, text) : undefined
  const answers = style.answers.map((a, i) => ({
    text: add(`answers.${i}.text`, a.text, text),
    ...(a.source === undefined ? {} : { source: add(`answers.${i}.source`, a.source, msgid) }),
  }))
  if (ops.length === 0) return { notEnding: false, answers: false, skipped: [] }
  const before = new Set(ops.filter((op) => skippedFor(op.id)).map((op) => op.id))
  const results = new Map(runRegexOps(ops, (id) => labels.get(id) ?? id).map((r) => [r.id, r.match]))
  const matched = (id: string) => typeof results.get(id) === 'string'
  return {
    notEnding: notEnding !== undefined && matched(notEnding),
    answers: answers.some((a) => matched(a.text) && (a.source === undefined || matched(a.source))),
    skipped: [...labels]
      .filter(([id]) => !before.has(id) && skippedFor(id))
      .map(([, label]) => skipFinding(label)),
  }
}

// The same concern as the rule above, at the end of a sentence rather than a
// label: a full stop the source has and the translation drops, or the reverse.
const sentenceEnd: Rule = (entry, ctx) => {
  const text = entry.msgstr.find(Boolean)
  if (!text) return []
  const style = ctx.sentenceEnd ? sentenceEndOf(ctx.sentenceEnd, entry.msgid, text) : undefined
  // The source is English, so only the translation is read in its own style.
  const source = endsSentence(entry.msgid)
  // Where the source ends a sentence, the abbreviation's dot ends it too, as
  // English writes "at 9 a.m." without a second stop.
  const target =
    style?.notEnding === true || (!source && DOTTED_ABBREVIATION.test(text))
      ? false
      : endsSentence(text) || (source && style?.answers === true)
  const skipped = style?.skipped ?? []
  if (source === target) return skipped
  if (source && ctx.sentenceEnd?.unmarked) return skipped
  return [
    ...skipped,
    {
      rule: 'punctuation',
      severity: 'suspect',
      message: source
        ? 'the source ends a sentence and the translation does not'
        : 'the translation ends a sentence and the source does not',
    },
  ]
}

/**
 * Line breaks are structure, not whitespace: an email body, a changelog, a
 * multi-line notice. 15 of 69,229 approved strings lose one, usually a whole
 * line with it.
 *
 * An error, and deliberately not repairable: the count is provable, but nothing
 * here knows which line the missing break belonged after.
 */
const lineBreaks: Rule = (entry) => {
  const text = entry.msgstr.find(Boolean)
  if (!text) return []
  const count = (value: string) => (value.match(/\n/g) ?? []).length
  const source = count(entry.msgid)
  const target = count(text)
  if (source === target) return []
  return [
    {
      rule: 'line-breaks',
      severity: 'error',
      message: `the source has ${source} line break${source === 1 ? '' : 's'} and the translation ${target}`,
    },
  ]
}

/**
 * An ampersand the translation kept. Turkish writes the conjunction as a word,
 * so "Date & Time" is "Tarih ve Saat".
 *
 * Entities and query strings are not the conjunction: `&hellip;`, `&#8220;` and
 * `?a=1&b=2` are left alone. 89 of 69,229 approved strings keep one, nearly all
 * of them labels, and the few that are right are product names like
 * "WooCommerce Shipping & Tax", which is why this asks rather than proves.
 */
const CONJUNCTION_AMP = /&(?!\w{1,8};|#\d)(?![^\s=]*=)/
const ampersand: Rule = (entry, ctx) => {
  const text = entry.msgstr.find(Boolean)
  if (!text) return []
  const stripUrls = (value: string) => value.replace(/\S+=\S*&\S*/g, ' ')
  if (!CONJUNCTION_AMP.test(stripUrls(entry.msgid)) && !/&amp;/.test(entry.msgid)) return []
  const target = stripUrls(text)
  if (!CONJUNCTION_AMP.test(target) && !/&amp;/.test(target)) return []
  return [
    {
      rule: 'ampersand',
      severity: 'suspect',
      // Named by the locale rather than as Turkish: a rules file can enable
      // this for any language, and a finding that names the wrong one is
      // read by the contributor as a mistake in the tool.
      message: `the translation keeps "&" where ${languageName(ctx.locale)} writes the conjunction as a word`,
    },
  ]
}

/**
 * How Turkish writes a number beside a symbol. Today that is the percent sign,
 * which goes before the number and closed up: %25, never % 25. Named for the
 * family rather than the check, since the rest of TDK's rules on numerals are
 * described in notes/ideas.md and would join this one rather than crowd the rule
 * list. 3 of 69,229 approved strings put a space there.
 */
const numberFormat: Rule = (entry, ctx) => {
  const text = entry.msgstr.find(Boolean)
  if (!text) return []
  if (!/%\s+\d/.test(text)) return []
  return [
    {
      rule: 'number-format',
      severity: 'suspect',
      // The check itself stays Turkish-shaped, percent before the number;
      // only the language it names follows the locale. Generalising the
      // placement per language is deferred (#2).
      message: `${languageName(ctx.locale)} writes the percent sign closed up to its number, as %25`,
    },
  ]
}

// A user-supplied name may be several words (Türk Dil Kurumu), and TDK capitalizes
// every one of them, so the whole phrase has to be recognized before any single
// word can be excused. The final word is matched by prefix because Turkish
// attaches suffixes to it (Kurumu'nun).
function phraseIndices(all: Word[], phrases: string[][], locale: Locale): Set<number> {
  const covered = new Set<number>()
  const stems = all.map((w) => lower(acronymStem(w.text), locale))

  for (const phrase of phrases) {
    for (let start = 0; start + phrase.length <= all.length; start++) {
      const matches = phrase.every((part, offset) => {
        const token = stems[start + offset]!
        return offset === phrase.length - 1 ? token.startsWith(part) : token === part
      })
      if (!matches) continue
      for (let offset = 0; offset < phrase.length; offset++) covered.add(start + offset)
    }
  }
  return covered
}

// TDK madde Ç capitalizes a day or month name only when it states a specific
// date, so a neighbouring number is what makes the capital legitimate. In a .po
// string that number is often a placeholder, which `scan` leaves standing as one.
function inDateContext(index: number, all: Word[]): boolean {
  const numeric = (w?: Word) => w !== undefined && /^\d/.test(w.text)
  return numeric(all[index - 1]) || numeric(all[index + 1])
}

// A capital is legitimate when it is a brand, or a proper noun the locale's
// orthography capitalizes; suffixes attach directly (Mayıs'ta), so match the stem.
function isExemptCapital(
  word: string,
  index: number,
  all: Word[],
  ctx: RuleContext,
  named: Set<number>,
): boolean {
  if (named.has(index)) return true
  const lowered = lower(acronymStem(word), ctx.locale)
  if (ctx.brands.has(lowered)) return true
  if (ctx.properNouns.always.some((noun) => lowered.startsWith(noun))) return true
  if (ctx.properNouns.dateOnly.some((noun) => lowered.startsWith(noun))) return inDateContext(index, all)
  return false
}

const titleCase: Rule = (entry, ctx) => {
  const text = entry.msgstr.find(Boolean)
  if (!text) return []
  const named = ctx.namePhrases.length > 0 ? phraseIndices(scan(text), ctx.namePhrases, ctx.locale) : new Set<number>()
  const exempt = (word: string, index: number, all: Word[]) => isExemptCapital(word, index, all, ctx, named)
  const extra = capitalizedWords(text, ctx.locale, exempt)
  if (extra.length === 0) return []

  const mirrored = isTitleCase(entry.msgid, ctx.locale, () => false) && isTitleCase(text, ctx.locale, exempt)
  return [
    {
      rule: 'title-case',
      severity: 'suspect',
      message: mirrored
        ? `title case mirrors the English source (${extra.join(', ')}); ${languageName(ctx.locale)} capitalizes only the first word and proper nouns`
        : `capitalizes ${extra.join(', ')} mid-string; ${languageName(ctx.locale)} capitalizes only the first word and proper nouns`,
    },
  ]
}

// A suffixing language keeps the stem intact, so a prefix match survives most
// inflection. Root mutation (kitap -> kitabı) still defeats it, which is why this
// rule only ever reports a suspicion for the AI to adjudicate. The tolerance is a
// profile setting because it is a property of the language, not of the rule.
function containsTerm(haystack: string, needle: string, stemRatio: number): boolean {
  if (haystack.includes(needle)) return true
  const stem = needle.slice(0, Math.ceil(needle.length * stemRatio))
  return stem.length >= 3 && haystack.includes(stem)
}

// `translations` is the flat list the glossary rule checks a translation
// against, and does not care which part of speech a wording belongs to: any
// approved wording passes. `rows` is what the prompt shows, so the model can
// tell the noun from the verb. They are de-duplicated differently on purpose:
// a translation approved as both a noun and a verb is one wording to the rule
// and two rows to the model.
export interface GlossaryMatch {
  term: string
  translations: string[]
  rows: GlossaryMatchRow[]
  // The source has the term only as a verb in -ed or -ing. Shown to a model and
  // checked by no rule, see verbForms: whoever says what was checked, as the
  // note on a memory match does, leaves it out.
  inflected?: true
}

// Each row's term lowered once per glossary rather than once per entry: the
// matcher runs for every row on every entry. Keyed on the array, which a
// context holds for its whole life. Not on the locale: a source term is
// English, and lowers by English rules in every locale.
interface LoweredTerms {
  rows: Array<{ item: GlossaryEntry; term: string; forms: string[]; verbs: string[] }>
  terms: ReadonlySet<string>
}
const LOWERED = new WeakMap<readonly GlossaryEntry[], LoweredTerms>()

function loweredTerms(ctx: RuleContext): LoweredTerms {
  const cached = LOWERED.get(ctx.glossary)
  if (cached) return cached
  // Read as they are meant, for the check and for the model alike: de has "Drag
  // &amp; drop", which no source was found to contain.
  const rows = ctx.glossary.map((stored) => {
    const item = { ...stored, sourceTerm: plainCell(stored.sourceTerm), translation: plainCell(stored.translation) }
    const term = lowerSource(item.sourceTerm)
    const isVerb = item.partOfSpeech?.trim().toLowerCase() === 'verb'
    return { item, term, forms: termForms(term), verbs: isVerb ? verbForms(term) : [] }
  })
  // A form that some row is already found under belongs to that row: "updated"
  // where the team lists it, and "setting" where it lists "settings".
  const covered = new Set(rows.flatMap((row) => row.forms))
  for (const row of rows) row.verbs = row.verbs.filter((form) => !covered.has(form))
  const lowered = { rows, terms: new Set(rows.map((row) => row.term)) }
  LOWERED.set(ctx.glossary, lowered)
  return lowered
}

/**
 * The English spellings a glossary term is found under: the term, its last
 * word made plural or singular, and a hyphenated term written closed and open.
 *
 * A row names one form and sources use the others. On a Masteriyo run the tr
 * glossary held "course", "quiz", "attempt", "highlights" and "add-on", and
 * "All Courses", "Export quizzes", "Quiz Attempts", "Course Highlight" and
 * "addon" were all passed over, so dozens of strings kept the wording the
 * glossary had replaced. Only the last word is inflected, since that is the one
 * English marks: "payment methods", not "payments method".
 *
 * The rules are the regular ones and nothing cleverer. They over-generate, and
 * that is safe where it makes a word no source contains ("statu" from
 * "status"); the one kind that is not is a form that is another real word, so
 * "es" is stripped only after s, x, z, ch and sh, or "themes" would be found
 * in "them". What is left ("new" found in "news") is a suspicion the reviewer
 * or the model reads, which is what the rule only ever reports.
 */
export function termForms(term: string): string[] {
  const forms = new Set<string>()
  for (const spelling of spellingsOf(term)) {
    const split = Math.max(spelling.lastIndexOf(' '), spelling.lastIndexOf('-')) + 1
    const head = spelling.slice(0, split)
    for (const word of wordForms(spelling.slice(split))) forms.add(head + word)
  }
  return [...forms].filter((f) => f.length >= 3)
}

function spellingsOf(term: string): string[] {
  return term.includes('-') ? [term, term.replaceAll('-', ''), term.replaceAll('-', ' ')] : [term]
}

/**
 * The regular -ed and -ing forms of a glossary verb. In a verb of several words
 * the first one changes, or the last: "logged in", "bulk edited".
 *
 * They bring the row to the model and never make a finding. A translation
 * changes its verb along with the source, so the glossary's own form is rightly
 * absent: with these in the rule, the flagged strings of approved Hindi core
 * went from 806 to 1,432, and of forty new ones read nearly all were correct,
 * "हटाया गया" for "deleted" where the row has "हटाएँ". Without them the model
 * was left to think that "deleted" is in no row at all.
 *
 * Only for rows marked as verbs: "stored" is no form of the noun for a shop.
 * Over-generated like the plurals, since "canceled" and "cancelled" are both
 * written and "visitted" by nobody.
 */
export function verbForms(term: string): string[] {
  const forms = new Set<string>()
  for (const spelling of spellingsOf(term)) {
    const parts = spelling.split(/([ -])/)
    for (const at of new Set([0, parts.length - 1])) {
      for (const word of inflected(parts[at]!)) forms.add([...parts.slice(0, at), word, ...parts.slice(at + 1)].join(''))
    }
  }
  // "The following plugins" is hardly ever about somebody who follows.
  forms.delete('following')
  return [...forms]
}

function inflected(verb: string): string[] {
  if (!/^[a-z]{3,}$/.test(verb)) return []
  if (/[^aeiou]y$/.test(verb)) return [`${verb.slice(0, -1)}ied`, `${verb}ing`]
  if (/[eoy]e$/.test(verb)) return [`${verb}d`, `${verb}ing`]
  if (verb.endsWith('e')) return [`${verb}d`, `${verb.slice(0, -1)}ing`]
  const forms = [`${verb}ed`, `${verb}ing`]
  // One vowel and one consonant at the end: "cropped", "quitting".
  if (!/(?:[^aeiou]|qu)[aeiou][^aeiouwxy]$/.test(verb)) return forms
  const doubled = [`${verb}${verb.at(-1)}ed`, `${verb}${verb.at(-1)}ing`]
  // Always doubled in a verb of one syllable, and without it "striped" and
  // "scraped" are other words. In a longer one it depends on the stress.
  return /^[^aeiou]*(?:qu)?[aeiou][^aeiouwxy]$/.test(verb) ? doubled : [...forms, ...doubled]
}

function wordForms(word: string): string[] {
  if (!/^\p{L}+$/u.test(word)) return [word]
  const forms = [word, ...pluralsOf(word)]
  // Singular.
  if (word.endsWith('ies')) forms.push(`${word.slice(0, -3)}y`)
  if (word.endsWith('zzes')) forms.push(word.slice(0, -3))
  if (/(s|x|z|ch|sh)es$/.test(word)) forms.push(word.slice(0, -2))
  if (word.endsWith('s') && !word.endsWith('ss')) forms.push(word.slice(0, -1))
  return forms
}

function pluralsOf(word: string): string[] {
  const forms: string[] = []
  if (/(s|x|z|ch|sh)$/.test(word)) forms.push(`${word}es`)
  if (/[aeiou]z$/.test(word)) forms.push(`${word}zes`)
  if (/[^aeiou]y$/.test(word)) forms.push(`${word.slice(0, -1)}ies`)
  if (!word.endsWith('s')) forms.push(`${word}s`)
  return forms
}

// Whether one term is the plural of the other: "likes" of "like", "post types"
// of "post type".
function isPluralOf(plural: string, singular: string): boolean {
  const split = Math.max(singular.lastIndexOf(' '), singular.lastIndexOf('-')) + 1
  const head = singular.slice(0, split)
  return plural.startsWith(head) && pluralsOf(singular.slice(split)).includes(plural.slice(head.length))
}

// The source text glossary terms are looked for in.
function glossarySource(msgid: string): string {
  // Tags out first, names and attributes with them: a translator keeps markup
  // as it is, so a term found there asks for a change nobody may make. On a
  // Masteriyo run "span" was flagged nineteen times from status counts and
  // "login" from a <login> tag. HTML_TAG wants a letter after the bracket, so
  // "items < 5" is left as text.
  // Web addresses go the same way: nobody can write the Hindi for "plugin" into
  // https://wordpress.org/plugins/%s/. Tags first, so an address in an href has
  // already gone with its tag.
  // And code and named placeholders, which must stay as written: "name" was
  // asked for in {{customer_name}}, and the model was told so too. Code before
  // the tags, which would otherwise leave its content behind as text.
  // Code is written in backticks too, and core names its fields in plain text:
  // "posts with a specific menu_order value" asked for "menu" and "order".
  // HTML code last: `&lt;b&gt;` is text about a tag, and must not become one.
  return lowerSource(withoutHtmlCode(withoutMarkup(msgid).replace(KEPT_NAMES, ' ')))
}

function withoutMarkup(msgid: string): string {
  return msgid
    .replace(CODE_ELEMENT, ' ')
    .replace(HTML_TAG, ' ')
    .replace(WEB_ADDRESS, ' ')
    .replace(NAMED_PLACEHOLDER, ' ')
    .replace(BACKTICKS, ' ')
    .replace(UNDERSCORED, ' ')
}

/**
 * Whether the source has a term that a kept name is part of, such as "Open
 * Graph" or "Open Graph image". The team that lists the name has decided how it
 * is written, so its row is followed although the name is out of glossarySource.
 */
function hasNamedTerm(msgid: string, form: string): boolean {
  const names = [...withoutMarkup(msgid).matchAll(KEPT_NAMES)].map(([name]) => lowerSource(name))
  return names.some((name) => hasWord(form, name)) && hasWord(lowerSource(withoutMarkup(msgid)), form)
}

/**
 * The binding glossary terms a source string actually contains.
 *
 * Shared by the glossary rule and the prompt so the two cannot disagree about
 * which terms apply, but for the ones marked `inflected`. The prompt carries these inline: asking the model to
 * look each one up costs a round trip per term, which on an agent that issues
 * tool calls one at a time is most of the time a batch takes.
 *
 * Terms shorter than three characters are skipped, and matching is on a whole
 * word, so `list` is not found inside `listen`.
 *
 * A row for a plural does not speak for the singular when the singular has a
 * row of its own. The tr glossary has like = "beğeni" and Likes = "beğeniler",
 * and every string with "like" was asked for the plural too. The other way
 * round both rows are listed: a language that keeps the noun singular after a
 * number writes "%d likes" with the singular row's wording.
 *
 * Given a plural entry's msgid_plural, its terms are listed as well, since the
 * rule checks the other forms against that wording.
 *
 * A verb found only in -ed or -ing is marked `inflected` and listed last: a
 * prompt shows a limited number of terms, and these must not take the place of
 * one that the source has as it stands.
 */
export function glossaryMatches(msgid: string, ctx: RuleContext, msgidPlural?: string): GlossaryMatch[] {
  const text = msgidPlural === undefined ? msgid : `${msgid}\n${msgidPlural}`
  const source = glossarySource(text)
  // Asked once for the string: hardly any has such a name.
  const hasName = text.search(KEPT_NAMES) !== -1
  const byTerm = new Map<string, GlossaryMatch>()
  const { rows, terms } = loweredTerms(ctx)
  for (const { item, term, forms, verbs } of rows) {
    if (term.length < 3) continue
    // The substring test first: hasWord builds a regex, and this runs for
    // every glossary row on every entry, which on a real glossary and file
    // was seconds of a run spent compiling patterns for terms not present.
    const written = forms.filter((form) => (source.includes(form) && hasWord(source, form)) || (hasName && hasNamedTerm(text, form)))
    const isInflected = written.length === 0 && verbs.some((form) => source.includes(form) && hasWord(source, form))
    if (!isInflected && written.every((form) => terms.has(form) && isPluralOf(term, form))) continue
    const found = byTerm.get(term) ?? { term: item.sourceTerm, translations: [], rows: [], ...(isInflected ? { inflected: true as const } : {}) }
    // Compared under NFC, so a translation stored in both encodings is listed
    // once; the first spelling stored is the one kept. Rows follow the same
    // rule, with the part of speech and note beside it: the same wording under
    // the same part of speech and note is one row however it was encoded.
    const nfc = item.translation.normalize('NFC')
    if (!found.translations.some((t) => t.normalize('NFC') === nfc)) found.translations.push(item.translation)
    const row: GlossaryMatchRow = {
      translation: item.translation,
      ...(item.partOfSpeech ? { pos: item.partOfSpeech } : {}),
      ...(item.notes ? { note: item.notes } : {}),
    }
    const same = (r: GlossaryMatchRow) =>
      r.translation.normalize('NFC') === nfc && (r.pos ?? '') === (row.pos ?? '') && (r.note ?? '') === (row.note ?? '')
    if (!found.rows.some(same)) found.rows.push(row)
    byTerm.set(term, found)
  }
  const matches = [...byTerm.values()]
  return [...matches.filter((m) => !m.inflected), ...matches.filter((m) => m.inflected)]
}

/**
 * The glossary terms as both prompts render them on an entry: each term's
 * rows, keyed "tr" for the translation whatever the locale, since the prompt
 * names the target language elsewhere and a key per locale would make the
 * payload shape depend on it. An empty part of speech or note is left out.
 */
export function glossaryPayload(matches: readonly GlossaryMatch[]): Record<string, Array<{ tr: string; pos?: string; note?: string }>> {
  return Object.fromEntries(
    matches.map((g) => [
      g.term,
      g.rows.map((r) => ({ tr: r.translation, ...(r.pos ? { pos: r.pos } : {}), ...(r.note ? { note: r.note } : {}) })),
    ]),
  )
}

/**
 * One term's part of a per-entry cache key: everything glossaryPayload
 * renders for it, so a part of speech or note edited on one row re-asks the
 * entries that carry that term and no others. Shared by the audit key and the
 * draft review key so the two cannot drift from the prompt, or from each other.
 *
 * The rows are written as JSON rather than joined with separators. A first
 * version joined fields with "/" and rows with "|", but translations carry "/"
 * (nl writes "waarschuwing/waarschuwingen") and notes are free text, so two
 * different glossaries could spell the same key. The audit key would still
 * part them through configHash's glossary hash; the draft review key has no
 * such second look, and would serve one glossary's verdicts for the other.
 */
export function glossaryKey(match: GlossaryMatch): string {
  return `${match.term}=${JSON.stringify(match.rows.map((r) => [r.translation, r.pos ?? '', r.note ?? '']))}`
}

/**
 * The wordings one glossary row approves, as separate strings.
 *
 * A row's translation is a single field, and translators fill it with more
 * than one wording because GlotPress does not search it strictly: nl stores
 * "waarschuwing/waarschuwingen", tr and es list synonyms with commas, ar and
 * fa with the Arabic comma ("تنسيق، أسلوب"), es abbreviates a plural as
 * "dependiente/s". Matched whole, such a row is found in no translation at
 * all, so the rule flagged "Noodwaarschuwing" exactly as it flagged
 * "Noodmelding", and a check that fires on the right answer teaches everyone
 * to ignore it.
 *
 * Parts under three characters are dropped, the same floor glossaryMatches
 * puts on a source term: the "s" of a suffix row is not a word to look for, and
 * a two-letter fragment would be found inside almost anything. A row with
 * nothing left keeps its whole string, so it behaves as it did before. Prose
 * ("guardar o ahorrar, según contexto") splits into pieces no translation
 * contains, which leaves it flagged, as it was; a human reads the row there.
 *
 * A note in brackets is no part of the wording: uk has "група (таксономії)" for
 * term and ar "واجهة المستخدم (UI)" for UI, and a translation without the note
 * was reported. So the wording counts without its notes as well as with them.
 * What is left is held to the same three characters, but to two in a script
 * that writes no spaces, where that is a whole word.
 *
 * Every comparison of a translation against a glossary row goes through this,
 * so the rule, and anything that asks it, cannot disagree about what a row
 * allows.
 */
export function glossaryAlternatives(translation: string): string[] {
  const parts: string[] = []
  const add = (raw: string, isLong: (part: string) => boolean): void => {
    const part = raw.trim().normalize('NFC')
    if (isLong(part) && !parts.includes(part)) parts.push(part)
  }
  const isThree = (part: string): boolean => [...part].length >= 3
  for (const raw of translation.split(BETWEEN_WORDINGS)) add(raw, isThree)
  const whole = parts.length > 0 ? [] : [translation]
  const bare = withoutNotes(translation)
  if (bare !== translation) for (const raw of bare.split(BETWEEN_WORDINGS)) add(raw, (part) => isThree(part) || TWO_SIGNS.test(part))
  return [...whole, ...parts]
}

// A comma, a slash, a semicolon or a bar, and those of Arabic and Chinese.
const BETWEEN_WORDINGS = /[/,;|\u060C\u061B\uFF1B]/
const TWO_SIGNS = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{2}$/u

function glossaryComparable(value: string, locale: Locale): string {
  return withoutPointing(comparable(withoutUnseen(withoutHtmlCode(value)), locale))
}

// Keyed by the glossary's wording as the check compares it.
type GlossaryForms = ReadonlyMap<string, readonly RegExp[]>

/**
 * The rules file's glossaryForms, ready for the glossary check.
 *
 * A glossary lists one form of a verb and a sentence needs another: tr has
 * "onaylamak" for approve and a button says "Onayla". The stem ratio cannot
 * cover this, since one number has to fit every term. The locale team lists the
 * form, and it is looked for as written, whatever follows it, so "onayla" also
 * covers "onaylayın" and "onaylandı".
 *
 * Only at the start of a word: "ekle" (add) ends "destekle" (support). A
 * combining mark before the form counts as part of a word, because in
 * Devanagari the character before is often a vowel sign and not a letter.
 */
function compileGlossaryForms(forms: Record<string, string[]> | undefined, locale: Locale): GlossaryForms | undefined {
  if (!forms) return undefined
  const compiled = new Map<string, RegExp[]>()
  for (const [wording, list] of Object.entries(forms)) {
    const key = glossaryComparable(wording, locale)
    const patterns = list.map((form) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escapeRegExp(glossaryComparable(form, locale))}`, 'u'))
    compiled.set(key, [...(compiled.get(key) ?? []), ...patterns])
  }
  return compiled
}

/**
 * Whether the source has a missed term only as part of longer glossary terms
 * the translation does use.
 *
 * The de glossary has post type = "Inhaltstyp" and post = "Beitrag", so its own
 * wording of the first was reported as missing the second. The longer row is the
 * team's word on that phrase. It counts only when its own translation is there,
 * and a "post" elsewhere in the string is still looked for.
 */
function insideUsedTerm(msgid: string, missed: GlossaryMatch, used: readonly GlossaryMatch[]): boolean {
  const forms = termForms(lowerSource(missed.term))
  const longer = used
    .flatMap((match) => termForms(lowerSource(match.term)))
    .filter((form) => forms.some((f) => form.length > f.length && hasWord(form, f)))
    .sort((a, b) => b.length - a.length)
  if (longer.length === 0) return false
  const rest = longer.reduce((text, form) => text.replace(wholeWord(form, 'gu'), ' '), glossarySource(msgid))
  return !forms.some((form) => hasWord(rest, form))
}

/**
 * Whether a missed term's other number is there in the translation instead.
 *
 * "%d likes" finds both like and Likes. Turkish writes "%d beğeni", which is the
 * singular row's wording and right, so a plural row is answered by its singular.
 * The singular row is answered by the plural one only where the source has no
 * singular: in "Likes on posts you like" each word is asked for on its own.
 */
function otherNumberUsed(msgid: string, missed: GlossaryMatch, used: readonly GlossaryMatch[]): boolean {
  const term = lowerSource(missed.term)
  return used.some((match) => {
    const other = lowerSource(match.term)
    return isPluralOf(term, other) || (isPluralOf(other, term) && !hasWord(glossarySource(msgid), term))
  })
}

const glossary: Rule = (entry, ctx) => {
  const text = entry.msgstr.find(Boolean)
  if (!text) return []
  const target = glossaryComparable(text, ctx.locale)

  const missed: GlossaryMatch[] = []
  const used: GlossaryMatch[] = []
  for (const match of glossaryMatches(entry.msgid, ctx)) {
    if (match.inflected) continue
    const accepted = match.translations.flatMap((t) => glossaryAlternatives(t).map((a) => glossaryComparable(a, ctx.locale)))
    // By each wording, and by the whole row for a team that copies it as is.
    const listed = [...accepted, ...match.translations.map((t) => glossaryComparable(t, ctx.locale))]
    const isUsed =
      accepted.some((t) => containsTerm(target, t, ctx.profile.glossaryStemRatio)) ||
      listed.some((t) => ctx.glossaryForms?.get(t)?.some((form) => form.test(target)))
    ;(isUsed ? used : missed).push(match)
  }
  const reported = missed.filter((match) => !insideUsedTerm(entry.msgid, match, used) && !otherNumberUsed(entry.msgid, match, used))
  if (reported.length === 0) return []
  // Shown as stored, matched by alternative: the message is what a reviewer
  // and the model read, and the GTE's own wording is the clearer of the two.
  const terms = reported.map(
    (match) => `"${lowerSource(match.term)}" -> ${match.translations.map((t) => `"${comparable(t, ctx.locale)}"`).join(' / ')}`,
  )
  return [
    { rule: 'glossary', severity: 'suspect', message: `glossary term not used: ${terms.join('; ')}` },
  ]
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Whole word only, or `and` would be found inside `sandwich` and the source
// check would wave through exactly what it exists to catch.
function hasWord(haystack: string, needle: string): boolean {
  return wholeWord(needle, 'u').test(haystack)
}

function wholeWord(needle: string, flags: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(needle)}(?![\\p{L}\\p{N}])`, flags)
}

// Without its placeholders, or the name in `%sGitHub%s` reads as `sGitHub`.
function sourceWords(msgid: string): string[] {
  return strip(msgid).match(/\p{L}[\p{L}\p{N}]*/gu) ?? []
}

/**
 * The names in a source that a suffix can hang on: a brand from the list, or a
 * word with a capital inside it, as the source types them.
 *
 * It used to be every word the file ever capitalised in mid-sentence, and
 * interface copy capitalises `Program` and `Portal` as freely as a name. On the
 * approved Turkish memory, cut into files of 400 strings, that made 682
 * findings, most of them ordinary words (`Programı`, `Portalı`, and `Mayıs` for
 * `May`); this makes 22, of which 18 lack an apostrophe. The price is a name in
 * plain letters that is not on the list, which nothing in a source tells from a
 * noun.
 */
function namesIn(msgid: string): string[] {
  return sourceWords(msgid).filter(
    (word) => word.length >= 3 && /\p{Lu}/u.test(word) && (KNOWN_BRANDS.has(lowerSource(word)) || /\p{Ll}\p{Lu}/u.test(word)),
  )
}

// Any script's small letters, so no language's alphabet is written down here.
// Four at most: a longer ending is mostly the Turkish plural with a case after
// it, and that takes no apostrophe (`WordPresslerden`). A bare plural
// (`WordPressler`) is short enough to be reported all the same: to know it, the
// code would have to hold a language's suffixes, and the memory has none.
const BARE_SUFFIX = /^\p{Ll}{1,4}$/u

const apostrophe: Rule = (entry) => {
  const text = entry.msgstr.find(Boolean)
  if (!text) return []
  // Only this entry's own source: a suffixed name in a translation answers to
  // one there, typed the same way.
  const names = namesIn(entry.msgid)
  if (names.length === 0) return []
  // `Googlebot` starts with a brand and is a name of its own.
  const own = new Set(sourceWords(entry.msgid).map(lowerSource))
  const found = words(text).filter(
    (word) =>
      !/['’]/.test(word) &&
      !own.has(lowerSource(word)) &&
      names.some((name) => word.startsWith(name) && BARE_SUFFIX.test(word.slice(name.length))),
  )
  if (found.length === 0) return []
  const offenders = [...new Set(found)]
  return [
    {
      rule: 'apostrophe',
      severity: 'suspect',
      message: `proper noun takes a suffix without an apostrophe: ${offenders.join(', ')}`,
    },
  ]
}

/**
 * How a source and its context are looked up in the translation memory.
 *
 * Exported so the caller that resolves the memory and the rule that reads it
 * cannot disagree about the key. Context is part of it because gettext lets
 * the same English string mean two different things.
 */
export function tmKey(msgid: string, msgctxt?: string): string {
  return `${msgctxt ?? ''}\u0000${msgid}`
}

/**
 * The full stops among Unicode 17's sentence terminators: every
 * \p{Sentence_Terminal} except the question and exclamation marks, which change
 * what a sentence says, so a question against a statement is still a different
 * wording. Three of those are named as signs and only Unicode's notes say what
 * they are: Meetei Mayek's AHANG KHUDAM (U+AAF1, "= question mark") and Pahawh
 * Hmong's VOS THOM and VOS TSHAB CEEB (U+16B37, U+16B38), which "function as" a
 * question and an exclamation mark. Syriac's SUPRALINEAR FULL STOP (U+0701) also
 * marks questions in Biblical text, but it is named and mostly used as a stop,
 * so it stays.
 *
 * Written out rather than computed as the property minus those marks, because
 * V8 reads the property from the Unicode version Node ships. A question mark
 * added in a later version would then be stripped as a full stop without anyone
 * noticing. Listed, a newer Unicode changes nothing here: a full stop it adds
 * is reported as a difference until it is added, which is how every script's
 * stop was treated before this list existed, and visible, where the other way
 * round was silent.
 */
const FULL_STOPS =
  /[\u002E\u0589\u061D\u061E\u06D4\u0700-\u0702\u0837\u0839\u083D\u083E\u0964\u0965\u104A\u104B\u1362\u1368\u166E\u1735\u1736\u17D4\u17D5\u1803\u1809\u1AA8-\u1AAB\u1B4E\u1B4F\u1B5A\u1B5B\u1B5E\u1B5F\u1B7D-\u1B7F\u1C3B\u1C3C\u1C7E\u1C7F\u2024\u2CF9\u2E3C\u3002\uA4FF\uA60E\uA6F3\uA876\uA877\uA8CE\uA8CF\uA92F\uA9C8\uA9C9\uAA5D-\uAA5F\uAAF0\uABEB\uFE12\uFE52\uFF0E\uFF61\u{10A56}\u{10A57}\u{10F55}-\u{10F59}\u{10F86}-\u{10F89}\u{11047}\u{11048}\u{110BE}-\u{110C1}\u{11141}\u{11142}\u{111C5}\u{111C6}\u{111CD}\u{111DE}\u{111DF}\u{11238}\u{11239}\u{1123B}\u{1123C}\u{112A9}\u{113D4}\u{113D5}\u{1144B}\u{1144C}\u{115C2}\u{115C3}\u{115C9}-\u{115D7}\u{11641}\u{11642}\u{1173C}-\u{1173E}\u{11944}\u{11946}\u{11A42}\u{11A43}\u{11A9B}\u{11A9C}\u{11C41}\u{11C42}\u{11EF7}\u{11EF8}\u{11F43}\u{11F44}\u{16A6E}\u{16A6F}\u{16AF5}\u{16B44}\u{16D6E}\u{16D6F}\u{16E98}\u{1BC9F}\u{1DA88}]/u

/**
 * The full stop of any script, with the colon and the ellipsis, and any space
 * before them.
 *
 * A Latin-only class held every other script to a stricter standard: the danda
 * (।) ends 1,759 of 5,941 approved Hindi core translations, ۔ 1,295 of 4,061
 * Urdu ones and 。 3,241 of 8,142 Japanese ones, and a submission that dropped
 * one, or wrote "." for it, was reported as a different approved translation
 * where the same difference in German was not. The space is part of it because
 * some translators type one before the danda ("हो गया ।" in 28 approved Hindi
 * translations, 37 Nepali), and the fullwidth colon is the colon of Chinese,
 * where it ends 117 approved translations. The Tibetan shads are named because
 * Unicode does not count them as terminators, though the punctuation check
 * already reads them as the end of a bo or dz sentence.
 */
const TRAILING_STOP = new RegExp(`(?:[\\s:\\uFF1A\\u2026\\u0F0D\\u0F0E]|${FULL_STOPS.source})+$`, 'u')

// Case, spacing and a trailing full stop or colon are not a disagreement worth
// a reviewer's time. On a real submission they were 138 of 474 differences, and
// reporting them would have buried the 336 that mattered.
function sameWording(a: string, b: string, locale: Locale): boolean {
  const norm = (v: string): string =>
    comparable(v, locale)
      .trim()
      .replace(/\s+/g, ' ')
      .replace(TRAILING_STOP, '')
  return norm(a) === norm(b)
}

/**
 * The memory already holds a different translation of this exact source.
 *
 * Strong evidence, not a verdict, so it is only ever a suspicion. Either side
 * can be the wrong one: on a real submission the memory offered "Yazı tipi"
 * for "post type", which in Turkish means a font. What the rule is good at is
 * putting the two in front of someone who knows which is which.
 *
 * `inconsistent` asks this question of one file; this one asks it of
 * everything that came before.
 */
// The memory can hold several approved wordings for one source, so a conflict
// is a submission that matches none of them. Matching any one means the
// contributor picked a wording the locale has already approved.
const tmConflict: Rule = (entry, ctx) => {
  if (!ctx.tm) return []
  const text = entry.msgstr.find(Boolean)
  if (!text) return []
  const key = tmKey(entry.msgid, entry.msgctxt)
  const approved = ctx.tm.get(key)
  if (!approved || approved.length === 0) return []
  // Every row is from a readme or release notes: a wording chosen for prose
  // is no authority over an interface string, and on the vault's long-text
  // projects it differs often and for good reason. Matching such a row is
  // already silent below, so only the disagreement is dropped.
  if (ctx.tmWeak?.has(key)) return []
  if (approved.some((a) => sameWording(text, a, ctx.locale))) return []
  const named = approved.length === 1 ? JSON.stringify(approved[0]) : approved.map((a) => JSON.stringify(a)).join(', ')
  return [
    {
      rule: 'tm-conflict',
      severity: 'suspect',
      message: `the translation memory has ${approved.length === 1 ? 'a different approved translation' : 'different approved translations'}: ${named}`,
    },
  ]
}

/**
 * One source translated several ways in one file.
 *
 * Two entries that both have a context, and not the same one, are not compared:
 * the context is there because the source means something else in each, "Post"
 * as a noun and as a verb. Grouping by source and context together, as the
 * memory's key does, would say that too and switch the rule off, since a .po
 * holds each such pair once. An entry with no context is compared with all of
 * them, as nothing there says that the meaning differs.
 */
const inconsistent: Rule = (entry, ctx) => {
  const text = entry.msgstr.filter(Boolean).join('\0')
  if (!text) return []
  const own = entry.msgctxt ?? ''
  const wordings = [...(ctx.translationsByMsgid.get(entry.msgid)?.values() ?? [])]
  const variants = wordings.filter((contexts) => own === '' || contexts.has('') || contexts.has(own)).length
  if (variants < 2) return []
  return [
    {
      rule: 'inconsistent',
      severity: 'suspect',
      message: `the same source is translated ${variants} different ways in this file`,
    },
  ]
}

/**
 * A PHP date format whose translation prints a wrong date, or an English one
 * where the locale's rules file says how it writes dates. The detail is in
 * date-format.ts. Every problem goes into one finding, so a translation that
 * lost the year and gained a "J" counts once, as one entry with one rule.
 */
const dateFormat: Rule = (entry, ctx) => {
  if (!isDateFormat(entry.msgid, entry.msgctxt)) return []
  const text = entry.msgstr.find(Boolean)
  if (!text) return []
  const problems = dateFormatProblems(entry.msgid, text, ctx.dateTime, languageName(ctx.locale))
  if (problems.length === 0) return []
  return [
    {
      rule: 'date-format',
      severity: problems.some((p) => p.severity === 'error') ? 'error' : 'suspect',
      message: `date format: ${problems.map((p) => p.message).join('; ')}`,
    },
  ]
}

/**
 * A full name kept in English order where the locale's rules file says it
 * writes the family name first. The detail is in name-order.ts. A suspect,
 * not an error: the roles come from a comment or a context, and a string the
 * check misread should cost the contributor a look, not a rejection.
 */
const nameOrder: Rule = (entry, ctx) => {
  if (!ctx.names) return []
  const text = entry.msgstr.find(Boolean)
  if (!text) return []
  const message = nameOrderProblem(entry, text, ctx.names.order, languageName(ctx.locale))
  return message === undefined ? [] : [{ rule: 'name-order', severity: 'suspect', message }]
}

// Rules whose message is a list repair.ts reads item by item, where a note on
// the end would become part of the last item.
const LISTED_IN_MESSAGE = new Set(['glossary', 'apostrophe', 'title-case'])

/**
 * Runs a rule that compares one text with one source over every plural form.
 *
 * Read the first form against the singular alone, a tag lost from msgstr[1] or
 * a wrong term in it was never seen. The catalogue's formula says which source a
 * form answers to, as translate.wordpress.org reads it: the form that serves 1
 * the singular, the others the plural.
 *
 * The form for 1 may follow the plural instead, because it seldom serves 1
 * alone: Turkish shows it for 0 and Russian for 21. It is held to the source it
 * comes closer to. Without a formula the first form is the one for 1.
 */
const perForm = (rule: Rule): Rule => (entry, ctx) => {
  const plural = entry.msgidPlural
  if (plural === undefined) return rule(entry, ctx)
  const { msgidPlural: _, ...single } = entry
  const formForOne = ctx.pluralDistribution?.formForOne ?? 0
  const filled = entry.msgstr.flatMap((text, form) => (text ? [{ text, form }] : []))
  const forms = filled.map(({ text, form }) => {
    const against = (msgid: string) => rule({ ...single, msgid, msgstr: [text] }, ctx)
    const findings = against(plural)
    if (form !== formForOne || findings.length === 0) return { form, findings }
    const singular = against(entry.msgid)
    return { form, findings: singular.length <= findings.length ? singular : findings }
  })
  const merged = new Map<string, { finding: Finding; forms: number[] }>()
  for (const { form, findings } of forms) {
    for (const finding of findings) {
      const key = `${finding.rule}\0${finding.message}`
      const seen = merged.get(key) ?? { finding, forms: [] }
      seen.forms.push(form)
      merged.set(key, seen)
    }
  }
  // Named only when some forms are right, and never on a skipped locale rule,
  // which is no fault of a form.
  return [...merged.values()].map(({ finding, forms: at }) =>
    at.length === filled.length || LISTED_IN_MESSAGE.has(finding.rule) || finding.rule === CUSTOM_RULE
      ? finding
      : { ...finding, message: `${finding.message} (${at.map((form) => `msgstr[${form}]`).join(', ')})` },
  )
}

const RULES: Array<{ name: string; run: Rule }> = [
  { name: 'placeholder', run: placeholder },
  { name: 'html', run: perForm(html) },
  { name: 'plural-count', run: pluralCount },
  { name: 'whitespace', run: whitespace },
  { name: 'invisible', run: (entry, ctx) => invisibleFindings(entry.msgid, entry.msgstr, ctx.locale, entry.msgidPlural) },
  { name: 'untranslated', run: untranslated },
  { name: 'escaping', run: escaping },
  { name: 'punctuation', run: perForm(punctuation) },
  { name: 'punctuation', run: perForm(sentenceEnd) },
  { name: 'line-breaks', run: perForm(lineBreaks) },
  { name: 'ampersand', run: perForm(ampersand) },
  { name: 'number-format', run: perForm(numberFormat) },
  { name: 'title-case', run: perForm(titleCase) },
  { name: 'glossary', run: perForm(glossary) },
  { name: 'apostrophe', run: perForm(apostrophe) },
  { name: 'inconsistent', run: inconsistent },
  { name: 'tm-conflict', run: tmConflict },
  { name: 'date-format', run: dateFormat },
  { name: 'name-order', run: nameOrder },
  { name: 'control', run: (entry) => {
    const spec = controlSpec(entry)
    return spec ? controlFindings(entry, spec) : []
  } },
  { name: CUSTOM_RULE, run: (entry, ctx) => customFindings(entry, ctx.customPatterns ?? [], ctx.locale) },
]

export function runRules(entry: AuditEntry, ctx: RuleContext): Finding[] {
  // A control string answers to its own rule alone. "on" kept as "on" is
  // right, and the untranslated or title-case rules firing on it would invite
  // the model to translate a switch into a word. Silenced even when a locale
  // turns the control rule off: that silences the check, not the protection.
  if (controlSpec(entry)) {
    return ctx.profile.rules.has('control') ? RULES.filter((r) => r.name === 'control').flatMap((r) => r.run(entry, ctx)) : []
  }
  return RULES.filter((rule) => ctx.profile.rules.has(rule.name)).flatMap((rule) => rule.run(entry, ctx))
}
