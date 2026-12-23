import { PRINTF_PLACEHOLDER } from '../draft/placeholders.js'
import type { TranslationUnit } from '../types.js'

// These judge English source strings, for the developer who wrote them. The
// rules in src/audit judge a translation against its source; the two sets
// share the placeholder pattern and nothing else.

export type Level = 'error' | 'warning'

export const RULE_IDS = [
  'translators-comment',
  'unordered-placeholders',
  'plural-placeholders',
  'plural-without-count',
  'concatenation',
  'ambiguous-word',
  'same-text-different-use',
  'markup-in-string',
  'typography',
  'count-without-plural',
] as const

export type RuleId = (typeof RULE_IDS)[number]

export interface Rule {
  id: RuleId
  level: Level
  // One sentence on the fix, shown once under each rule's findings.
  fix: string
  test(unit: TranslationUnit): boolean
}

// %% goes first, so "%%s" is the literal text "%s" and not a placeholder.
// Inside a URL, percent-encoding goes too: %20b or %2F reads as a placeholder
// to the shared pattern, and here it would raise an error no marker can
// silence. Only the two hex digits after a percent sign go, so a real %s or
// %1$s in a URL, which WordPress strings often carry, is kept.
export function printfPlaceholders(text: string): string[] {
  // %% first, as printf reads it: in a URL, %%20 is a literal %20.
  const literal = text.replaceAll('%%', '')
  const decoded = literal.replace(/https?:\/\/[^\s"'<>]*/gi, (url) => url.replace(/%[0-9A-Fa-f]{2}/g, ''))
  return [...decoded.matchAll(new RegExp(PRINTF_PLACEHOLDER, 'g'))].map((m) => m[0])
}

const forms = (unit: TranslationUnit): string[] =>
  unit.msgidPlural === undefined ? [unit.msgid] : [unit.msgid, unit.msgidPlural]

const positioned = (placeholder: string): boolean => /^%\d+\$/.test(placeholder)

const unpositioned = (placeholders: string[]): string[] =>
  placeholders.map((p) => p.replace(/^%\d+\$/, '%')).sort()

// The words a sentence fragment ends on when the rest of the sentence is
// glued on in code: "Posted by" + name, "Read more of" + title.
const JOINING_WORDS = new Set(['of', 'and', 'or', 'the', 'a', 'an', 'to', 'for', 'by', 'with', 'from', 'in', 'on', 'at', 'than'])

// English UI words that are a noun and a verb at once. "Post" is a blog post
// or the act of posting, and most languages translate the two differently, so
// one string serving both is wrong in one of its places whatever the
// translator picks.
const AMBIGUOUS_WORDS = new Set(
  [
    'Post', 'Order', 'Archive', 'Free', 'Update', 'Draft', 'Comment', 'Filter', 'Export', 'Import',
    'Display', 'View', 'Set', 'Close', 'Open', 'Book', 'Charge', 'Return', 'Ship', 'Pin',
    'Tag', 'Feed', 'Like', 'Share', 'Schedule', 'Review', 'Report', 'Download', 'Upload', 'Save',
    'Publish',
  ].map((w) => w.toLowerCase()),
)

// Whole phrases that end on in or on: "Log in", "Turn on". The second word
// belongs to the verb, not to text glued on after it.
const PHRASAL_VERBS = new Set(['log', 'logged', 'sign', 'signed', 'opt', 'check', 'checked', 'zoom', 'turn', 'switch', 'plug', 'plugged', 'built', 'add', 'drop'])
// One-word toggle labels, beside "Off".
const TOGGLE_LABELS = new Set(['on', 'in'])

function endsOnJoiningWord(text: string): boolean {
  const m = /([\p{L}']+)$/u.exec(text)
  if (!m) return false
  const last = m[1]!.toLowerCase()
  if (!JOINING_WORDS.has(last)) return false
  // "N/A" and date formats such as "g:i a" are single letters throughout:
  // their last "a" is a letter or PHP's am/pm code, not the article.
  // Taking "a" off the list instead would also pass "Select a", which is a
  // fragment.
  if (text.match(/\p{L}+/gu)!.every((word) => word.length === 1)) return false
  // "Add-on", "Opt-in", "Built-in": one hyphenated word, not a fragment.
  if (text[m.index - 1] === '-') return false
  const previous = /([\p{L}']+)$/u.exec(text.slice(0, m.index).trimEnd())?.[1]?.toLowerCase()
  if (previous === undefined) return !TOGGLE_LABELS.has(last)
  return !((last === 'in' || last === 'on') && PHRASAL_VERBS.has(previous))
}

const isAmbiguousWord = (unit: TranslationUnit): boolean =>
  unit.msgctxt === undefined && AMBIGUOUS_WORDS.has(unit.msgid.trim().toLowerCase())

// The word right after the number is what it counts; with none, as in
// "Items found: %d", nothing changes with it. Words that cannot be counted
// come after a position ("%1$d of %2$d"), a range ("%d or more",
// "%1$d x %2$d") or an id that starts a sentence ("%1$d is a refund order").
const NOT_COUNTED = new Set([
  'of', 'out', 'to', 'and', 'or', 'x', 'by', 'in', 'on', 'at', 'for', 'from', 'with', 'within', 'without', 'per', 'than',
  'as', 'below', 'above', 'under', 'over', 'into', 'until', 'since', 'after', 'before', 'via', 'against', 'across',
  'through', 'during', 'when', 'while', 'is', 'are', 'was', 'were', 'be', 'been', 'has', 'have', 'had', 'will', 'can',
  'must', 'does', 'the', 'a', 'an', 'this', 'that', 'these', 'those', 'more', 'less', 'fewer',
])
// Abbreviations do not change with the number in the languages that need
// plural forms ("5 MB" in Russian and Polish too), so "%d px" is fine. Units,
// and am and pm after an hour. English writes some with an s for more than
// one ("%d hrs", "%d mins"), but it is still an abbreviation, which those
// languages leave as it is, so both spellings are here.
const UNITS = new Set([
  'px', 'em', 'rem', 'pt', 'vw', 'vh', 'dpi', 'ppi', 'fps', 'b', 'kb', 'mb', 'gb', 'tb', 'kib', 'mib', 'gib', 'kbps', 'mbps',
  'ms', 's', 'sec', 'secs', 'min', 'mins', 'h', 'hr', 'hrs', 'wk', 'wks', 'yr', 'yrs', 'pc', 'pcs', 'hz', 'khz', 'mhz', 'ghz',
  'mm', 'cm', 'm', 'km', 'mg', 'g', 'kg', 'lb', 'lbs', 'oz', 'ft', 'k', 'am', 'pm',
])
// A number after a noun names something by its number ("Comment %d does not
// exist", "Step %d of %d"), and a list of such nouns would never end: any
// object a plugin stores has an id. So a number after a word counts only
// when that word leads into a count: these, the verbs that ask for an action
// on several items, and verbs and adverbs ending in -ed, -ing or -ly
// ("Removed %d", "Displaying %d", "Currently %d"). Three letters before the
// ending, so "Ring %d" and "July %d" are not read as one.
const LEADS_INTO_COUNT = new Set([
  'of', 'than', 'in', 'for', 'with', 'within', 'after', 'about', 'over', 'under', 'at', 'to', 'except', 'between', 'and',
  'or', 'x', 'all', 'least', 'most', 'only', 'just', 'every', 'first', 'total', 'maximum', 'minimum', 'max', 'min', 'have',
  'has', 'had', 'is', 'are', 'was', 'were', 'be', 'been', 'now', 'show', 'hide', 'select', 'remove', 'delete', 'sync',
])

// What can stand between a number and its words without changing which word
// is counted: whitespace, a non-breaking space written as an entity (WordPress
// strings use it to keep a number on the line of its noun), and markup, as in
// "<strong>%d</strong> items". Skipped on both sides of the number, since
// skipping it only after would lose the word before: "Step <b>%d</b> settings"
// would read as a count at the start of a string and be reported, where
// "Step %d settings" is not.
const HTML_TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/i
const GAP = String.raw`(?:\s|&nbsp;|&#160;|${HTML_TAG.source})`
const COUNTED_AFTER = new RegExp(String.raw`^${GAP}+(\p{L}+)`, 'iu')
const GAP_BEFORE = new RegExp(String.raw`${GAP}+$`, 'iu')

function countsWithoutPlural(text: string): boolean {
  // %% first, so "%d%%" is a percentage and "%%d" is not a placeholder.
  const masked = text.replaceAll('%%', '\0\0')
  for (const m of masked.matchAll(new RegExp(PRINTF_PLACEHOLDER, 'g'))) {
    // Only the integer conversions. A count passed through
    // number_format_i18n() is a %s and is missed, but reading %s as a number
    // would flag "%s settings" where %s is a plugin's name, and most %s are
    // names.
    if (!/[du]$/.test(m[0])) continue
    const counted = COUNTED_AFTER.exec(masked.slice(m.index + m[0].length))?.[1]?.toLowerCase()
    if (counted === undefined || NOT_COUNTED.has(counted) || UNITS.has(counted)) continue
    const before = masked.slice(0, m.index).replace(GAP_BEFORE, '')
    // An id ("#%d", "No. %d") or a year ("© %d", "Copyright %d").
    if (/(?:#|№|\bno\.|©|&copy;|\bcopyright)$/i.test(before)) continue
    // A placeholder before the number ("%1$s %2$d") is not a word.
    const word = /(?<![%$\d\p{L}])\p{L}+$/u.exec(before)?.[0]?.toLowerCase()
    if (word === undefined || LEADS_INTO_COUNT.has(word) || /.{3}(?:ed|ing|ly)$/.test(word)) return true
  }
  return false
}

const referenceFile = (ref: string): string => ref.replace(/:\d+$/, '')

const URL = /https?:\/\//i
// A string that is only a URL is translated on purpose, so a locale can link
// to its own site, and it has no markup around it for a translation to break.
// It may carry placeholders, as https://wordpress.org/support/article/%s/
// does, so anything a URL can hold may follow the scheme. Not a quote or an
// angle bracket: https://wordpress.org/%s">link is one half of a split link,
// the markup this rule is for. printfPlaceholders ends a URL at the same
// characters.
// Leaving URLs out of the rule instead would also pass a URL inside a
// sentence, which belongs in a placeholder.
export const URL_ONLY = /^https?:\/\/[^\s"'<>]+$/i

export const RULES: readonly Rule[] = [
  {
    id: 'translators-comment',
    level: 'error',
    // "Add a comment" read as a false positive to a developer whose comment
    // sits above sprintf( or before a ternary's ?, where make-pot drops it.
    // Reading the source to tell a dropped comment from a missing one was the
    // alternative; naming where make-pot looks covers both in one sentence.
    fix: "Put a /* translators: */ comment on the line directly above the __() call itself, saying what each placeholder stands for; make-pot does not carry one that sits above an outer sprintf() or before a ternary's ? or :.",
    test: (unit) =>
      forms(unit).some((t) => printfPlaceholders(t).length > 0) &&
      !unit.comments.some((c) => /^\s*translators:/i.test(c)),
  },
  {
    id: 'unordered-placeholders',
    level: 'error',
    fix: 'Number the placeholders (%1$s, %2$s), so a translation can put them in a different order.',
    test: (unit) =>
      forms(unit).some((t) => {
        const found = printfPlaceholders(t)
        return found.length >= 2 && found.some((p) => !positioned(p))
      }),
  },
  {
    id: 'plural-placeholders',
    level: 'error',
    fix: 'Use the same placeholders in the singular and the plural: "One item" beside "%d items" is wrong in languages that use the singular form for other numbers too.',
    test: (unit) => {
      if (unit.msgidPlural === undefined) return false
      const plural = printfPlaceholders(unit.msgidPlural)
      if (plural.length === 0) return false
      return unpositioned(printfPlaceholders(unit.msgid)).join(' ') !== unpositioned(plural).join(' ')
    },
  },
  {
    id: 'plural-without-count',
    level: 'error',
    fix: 'Put the number in the plural form (%d), or use __() if the text does not depend on a count.',
    test: (unit) => unit.msgidPlural !== undefined && printfPlaceholders(unit.msgidPlural).length === 0,
  },
  {
    id: 'concatenation',
    level: 'warning',
    fix: 'Make the whole sentence one string with placeholders instead of joining pieces in code; word order differs between languages.',
    test: (unit) => {
      const text = unit.msgid
      if (text.length === 0) return false
      if (text !== text.trim()) return true
      if (endsOnJoiningWord(text)) return true
      return /^[\p{P}\p{S}\s]+$/u.test(text)
    },
  },
  {
    id: 'ambiguous-word',
    level: 'warning',
    fix: 'Add a context with _x() saying whether this is a noun or a verb; many languages translate the two differently.',
    test: isAmbiguousWord,
  },
  {
    id: 'same-text-different-use',
    level: 'warning',
    fix: 'This short string is used in several files. If the uses differ, give each its own context with _x(), so each can be translated on its own.',
    test: (unit) => {
      if (unit.msgctxt !== undefined || isAmbiguousWord(unit)) return false
      const words = unit.msgid.trim().split(/\s+/).filter(Boolean)
      if (words.length < 1 || words.length > 3) return false
      // Block plugins commit build/ beside src/, and make-pot reads both, so a
      // built copy is not a second use. Counted only when a source file is
      // referenced too, so a plugin that ships only build/ is still checked.
      const files = [...new Set(unit.references.map(referenceFile))]
      const sources = files.filter((f) => !/(?:^|\/)build\//.test(f))
      return (sources.length > 0 ? sources.length : files.length) >= 2
    },
  },
  {
    id: 'markup-in-string',
    level: 'warning',
    fix: 'Keep HTML and URLs out of the string: use a placeholder and add the markup or URL in code, where a translation cannot break it.',
    test: (unit) => forms(unit).some((t) => HTML_TAG.test(t) || (URL.test(t) && !URL_ONLY.test(t.trim()))),
  },
  {
    id: 'typography',
    level: 'warning',
    fix: 'Use the ellipsis character … instead of three full stops, and one space between words.',
    test: (unit) => forms(unit).some((t) => t.includes('...') || /\S {2,}\S/.test(t)),
  },
  {
    id: 'count-without-plural',
    level: 'warning',
    fix: 'Use _n() when the number counts something: the words beside it change with the number in many languages, often in more than two forms, and even where English has one form, as in "%d selected".',
    test: (unit) => unit.msgidPlural === undefined && countsWithoutPlural(unit.msgid),
  },
]
