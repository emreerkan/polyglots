import type { Finding, Locale } from '../types.js'
import { languageOf, splitLocale } from '../wporg/locales.js'

// Invisible characters in a translation the source does not have.
//
// They pass every review because nobody can see them: in GlotPress's list, in
// its editor, or in a .po file. tr_TR core had U+200E before tags and backticks,
// U+2060 at the end of sentences and pairs of U+200B, all Current, until the
// Make/Polyglots proposal of 2026-12-15 listed them. Removing one changes nothing
// a reader sees, which is why this is a repair the rules make on their own
// rather than a finding left for a person who cannot see what to delete.
//
// Several of them are correct in some scripts, so what counts as stray depends
// on the locale. The lists are built in, not read from a rules file: they are
// facts about scripts, the same for every team writing a language, and a wrong
// one is fixed in polyglots for everyone.

// Never part of UI text in any script. A word joiner or a byte order mark is an
// editor's or a clipboard's leftover; tag characters spell hidden text.
const ALWAYS = new Set([0x2060, 0xfeff])
const isTag = (cp: number) => cp >= 0xe0000 && cp <= 0xe007f

// How a right-to-left translator orders mixed text: marks, embeddings and
// isolates around a number, a placeholder or a Latin word. Embeddings and
// overrides are kept too, not only the marks: they are how older RTL
// translations fix the order, and a UI string is not code, so the Trojan
// Source concern about them does not apply here.
const DIRECTION = new Set([0x200e, 0x200f, 0x061c, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069])

// Chooses a letter's joined or separate form: Persian, Urdu and the other
// Arabic-script languages, the Indic scripts and their neighbours.
const JOINERS = new Set([0x200c, 0x200d])

// A line break opportunity in scripts that put no space between words.
const ZWSP = 0x200b

// GlotPress's locales.php marks these text_direction 'rtl', by slug. Syriac is
// added: it is written right to left, and wp.org has it, though GlotPress does
// not mark it. pa-pk is here and pa is not, which is why the slug is looked up
// before the language.
const RTL = new Set([
  'ar', 'arq', 'ary', 'azb', 'bcc', 'bgn', 'ckb', 'dv', 'fa', 'fa-af', 'ha', 'haz', 'he', 'nqo', 'pa-pk', 'ps', 'skr', 'snd', 'syr', 'ug', 'ur', 'yi',
])

// Scripts that need the joiners, by language. Every right-to-left locale is
// allowed them as well, since most are Arabic script.
const JOINER_LANGUAGES = new Set([
  'as', 'bho', 'bn', 'bo', 'brx', 'dzo', 'gu', 'hi', 'km', 'kn', 'mai', 'ml', 'mr', 'mya', 'ne', 'ory', 'pa', 'sa', 'si', 'ta', 'te',
])

// Thai, Lao, Khmer, Burmese, Tibetan and Dzongkha leave no space between words.
const WORD_BREAK_LANGUAGES = new Set(['bo', 'dzo', 'km', 'lo', 'mya', 'th'])

const NAMES: Record<number, string> = {
  0x061c: 'Arabic letter mark',
  0x200b: 'zero width space',
  0x200c: 'zero width non-joiner',
  0x200d: 'zero width joiner',
  0x200e: 'left-to-right mark',
  0x200f: 'right-to-left mark',
  0x202a: 'left-to-right embedding',
  0x202b: 'right-to-left embedding',
  0x202c: 'pop directional formatting',
  0x202d: 'left-to-right override',
  0x202e: 'right-to-left override',
  0x2060: 'word joiner',
  0x2066: 'left-to-right isolate',
  0x2067: 'right-to-left isolate',
  0x2068: 'first strong isolate',
  0x2069: 'pop directional isolate',
  0xfeff: 'byte order mark',
}

const label = (cp: number): string => {
  const hex = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`
  const name = NAMES[cp] ?? (isTag(cp) ? 'tag character' : undefined)
  return name ? `${hex} (${name})` : hex
}

/** Whether the locale has no use for this character, so it can only be stray. */
function strayIn(locale: Locale, cp: number): boolean {
  if (ALWAYS.has(cp) || isTag(cp)) return true
  const slug = splitLocale(locale).slug.toLowerCase()
  const language = languageOf(locale)
  const rtl = RTL.has(slug) || RTL.has(language)
  if (DIRECTION.has(cp)) return !rtl
  if (JOINERS.has(cp)) return !rtl && !JOINER_LANGUAGES.has(language)
  if (cp === ZWSP) return !WORD_BREAK_LANGUAGES.has(language)
  return false
}

// An emoji drawn as one picture is held together by invisible characters: a
// zero width joiner between two pictographs (👩‍💻, ❤️‍🔥, a skin tone or a
// variation selector before it) and a run of tag characters after a black flag
// spelling a region (the flags of England, Scotland and Wales). Removing them
// is not invisible: 👩‍💻 becomes 👩💻 and England's flag a black one. So they
// are part of the emoji, whatever the source has, in every locale.
const PICTOGRAPH = /\p{Extended_Pictographic}/u
const BLACK_FLAG = 0x1f3f4
const CANCEL_TAG = 0xe007f
const isSkinTone = (cp: number) => cp >= 0x1f3fb && cp <= 0x1f3ff

function inEmoji(cps: number[], i: number): boolean {
  const cp = cps[i]!
  if (cp === 0x200d) {
    const before = cps[i - 1]
    const after = cps[i + 1]
    if (before === undefined || after === undefined) return false
    const joinsFrom = PICTOGRAPH.test(String.fromCodePoint(before)) || isSkinTone(before) || before === 0xfe0f
    return joinsFrom && PICTOGRAPH.test(String.fromCodePoint(after))
  }
  if (isTag(cp)) {
    let start = i
    while (start > 0 && isTag(cps[start - 1]!)) start--
    let end = i
    while (end + 1 < cps.length && isTag(cps[end + 1]!)) end++
    return cps[start - 1] === BLACK_FLAG && cps[end] === CANCEL_TAG
  }
  return false
}

/** The positions of the stray characters in one form, as code points. */
function strayAt(source: string, cps: number[], locale: Locale): number[] {
  const found: number[] = []
  cps.forEach((cp, i) => {
    if (cp < 0x061c) return
    if (!strayIn(locale, cp) || source.includes(String.fromCodePoint(cp)) || inEmoji(cps, i)) return
    found.push(i)
  })
  return found
}

const codePoints = (form: string): number[] => [...form].map((ch) => ch.codePointAt(0)!)

function describe(counts: Map<number, number>): string {
  return [...counts].map(([cp, n]) => (n > 1 ? `${label(cp)} ×${n}` : label(cp))).join(', ')
}

/**
 * Removes the stray invisible characters from every translated form. Returns
 * undefined when there was nothing to remove, so the caller can tell a repair
 * from a no-op, the same contract as repairMechanically.
 *
 * A form that is nothing but such characters is left alone: removing them would
 * turn a broken translation into a missing one without anyone deciding so. The
 * invisible rule still reports it.
 */
export function removeInvisible(
  msgid: string,
  forms: string[],
  locale: Locale,
  msgidPlural?: string,
): { forms: string[]; note: string } | undefined {
  // The plural source can hold what the singular does not.
  const source = `${msgid}${msgidPlural ?? ''}`
  const counts = new Map<number, number>()
  const cleaned = forms.map((form) => {
    const cps = codePoints(form)
    const at = new Set(strayAt(source, cps, locale))
    if (at.size === 0) return form
    const kept = String.fromCodePoint(...cps.filter((_, i) => !at.has(i)))
    if (kept.trim() === '') return form
    for (const i of at) counts.set(cps[i]!, (counts.get(cps[i]!) ?? 0) + 1)
    return kept
  })
  if (counts.size === 0) return undefined
  return { forms: cleaned, note: `removed invisible characters the source does not have: ${describe(counts)}` }
}

/** The rule: what is left after the repair, or what a model's fix put back. */
export function invisibleFindings(msgid: string, forms: string[], locale: Locale, msgidPlural?: string): Finding[] {
  const source = `${msgid}${msgidPlural ?? ''}`
  const found = new Set(
    forms.flatMap((form) => {
      const cps = codePoints(form)
      return strayAt(source, cps, locale).map((i) => cps[i]!)
    }),
  )
  if (found.size === 0) return []
  const which = [...found].map(label).join(', ')
  return [
    {
      rule: 'invisible',
      severity: 'error',
      message: `invisible character${found.size > 1 ? 's' : ''} the source does not have: ${which}`,
    },
  ]
}
