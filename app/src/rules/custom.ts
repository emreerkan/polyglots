import { lowerSource } from '../audit/rules/text.js'
import type { Finding, Locale } from '../types.js'
import { intlTag } from '../wporg/locales.js'
import { CUSTOM_RULE } from './names.js'
import { PATTERN_BUDGET_MS, runRegexOps, skippedFor, type RegexOp } from './sandbox.js'
import type { CustomPattern } from './schema.js'

interface Text {
  msgid: string
  msgidPlural?: string
  msgstr: string[]
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Every code point whose canonical decomposition is a given string, built on
// first use. NFC does not give these back: ड़ (U+095C), য় (U+09DF) and ਸ਼
// (U+0A36) are composition exclusions, so NFC decomposes them and a literal
// normalised either way never contains them. One scan of the code points that
// can decompose at all, nothing above U+2FA1D does, costs tens of
// milliseconds once per process. Every literal asks, through lettersAfter.
let precomposed: Map<string, string[]> | undefined

function precomposedTable(): Map<string, string[]> {
  if (!precomposed) {
    precomposed = new Map()
    for (let cp = 0; cp <= 0x2fa1f; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue
      const ch = String.fromCodePoint(cp)
      const nfd = ch.normalize('NFD')
      if (nfd === ch) continue
      const list = precomposed.get(nfd)
      if (list) list.push(ch)
      else precomposed.set(nfd, [ch])
    }
  }
  return precomposed
}

function precomposedOf(decomposed: string): readonly string[] {
  return precomposedTable().get(decomposed) ?? []
}

// For each base character, the marks that make a letter of their own with it:
// a nukta after ड is ड़ (U+095C), an acute after e is é. A literal
// letter written bare must not match a base one of these follows, or a pattern
// for साफ finds साफ़, which NFC always stores as फ plus a nukta, and
// a fix made from it adds a second nukta to a correct word. Not every mark: a
// vowel sign or a virama after a Hindi consonant makes no new letter, and a
// pattern for फाइल has to keep finding फाइलें and the conjunct फाइल्स. A
// precomposed character is how Unicode says a base and a mark are one letter,
// so the table above already holds the answer.
let lettersAfter: Map<string, string[]> | undefined

function marksMakingLetters(base: string): readonly string[] {
  if (!lettersAfter) {
    const marks = new Map<string, Set<string>>()
    for (const nfd of precomposedTable().keys()) {
      const [first, second] = [...nfd]
      if (first === undefined || second === undefined || !/^\p{M}$/u.test(second)) continue
      const set = marks.get(first)
      if (set) set.add(second)
      else marks.set(first, new Set([second]))
    }
    lettersAfter = new Map([...marks].map(([b, set]) => [b, [...set]]))
  }
  return lettersAfter.get(base) ?? []
}

// Each way the text can spell one letter and its marks: composed, decomposed,
// and with a precomposed code point NFC would not produce. The precomposed
// one may cover only the first marks: in कड़ी the nukta and the vowel sign
// follow one base, and U+095C takes the base and the nukta, not the vowel.
function spellings(cluster: string): string[] {
  const nfd = [...cluster.normalize('NFD')]
  const forms = new Set([cluster.normalize('NFC'), nfd.join('')])
  for (let end = 2; end <= nfd.length; end++) {
    const rest = nfd.slice(end).join('')
    for (const ch of precomposedOf(nfd.slice(0, end).join(''))) forms.add(ch + rest)
  }
  return [...forms]
}

// Keyed by locale and text. Every entry asks again for every pattern, and the
// casing and encodings of each letter are the same answer each time; the
// RegExp itself is still made fresh per call, for the reason regexOf gives.
const literalSources = new Map<string, string>()

/**
 * A case-insensitive regex for a literal, built from the locale's own casing,
 * that finds the literal in whichever encoding the translation carries.
 *
 * JavaScript's `i` flag pairs i with I, which is wrong for Turkish, where i
 * pairs with İ and ı with I. Each letter becomes a class of its locale
 * upper and lower forms instead, so "içerik" finds "İçerik" and not "ICERIK".
 *
 * A letter is a base character with the marks that follow it, and the class
 * holds each of its encodings too, so a pattern written with the precomposed
 * ड़ finds ड plus a nukta, and the reverse (#25). The translation itself is
 * matched as typed rather than normalised first, which keeps every match at
 * its real offset: a fix replaces exactly what it matched and leaves the rest
 * of the string, encoding included, as the contributor wrote it.
 */
function literalRegex(text: string, locale: Locale): RegExp {
  const key = `${locale}\u0000${text}`
  let body = literalSources.get(key)
  if (body === undefined) {
    body = literalSource(text, locale)
    literalSources.set(key, body)
  }
  return new RegExp(body, 'gu')
}

function literalSource(text: string, locale: Locale): string {
  const tag = intlTag(locale)
  return (text.normalize('NFC').match(/\P{M}\p{M}*|\p{M}+/gu) ?? [])
    .map((letter) => {
      const forms = new Set(
        [letter, letter.toLocaleLowerCase(tag), letter.toLocaleUpperCase(tag)].flatMap(spellings),
      )
      const body = forms.size === 1 ? escapeRegExp(letter) : `(?:${[...forms].map(escapeRegExp).join('|')})`
      const marks = [...new Set([...forms].filter((form) => [...form].length === 1).flatMap(marksMakingLetters))]
      return marks.length === 0 ? body : `${body}(?!${marks.map(escapeRegExp).join('|')})`
    })
    .join('')
}

// A fresh RegExp per call: a shared one with the g flag keeps lastIndex
// between entries and would skip the next entry's match.
function regexOf(p: CustomPattern, locale: Locale): RegExp {
  return p.text !== undefined ? literalRegex(p.text, locale) : new RegExp(p.find!, `gu${p.ignoreCase ? 'i' : ''}`)
}

// The source is English whatever the locale, so its case is read as English.
// Read as Turkish, "Image" is "ımage", and a condition on "image" missed it.
//
// The plural source counts as well: the pattern is tried on every form of the
// translation, and most of those forms translate the plural. For notSource, one
// of the two that has the text is enough to keep the pattern quiet.
function applies(p: CustomPattern, entry: Text): boolean {
  if (p.whenSource === undefined && p.whenNotSource === undefined) return true
  const sources = [entry.msgid, entry.msgidPlural ?? ''].map(lowerSource)
  const has = (text: string) => sources.some((source) => source.includes(lowerSource(text)))
  return (p.whenSource === undefined || has(p.whenSource)) && (p.whenNotSource === undefined || !has(p.whenNotSource))
}

const translated = (form: string) => form.trim() !== ''

function message(p: CustomPattern, matched: string): string {
  if (p.kind === 'mistake') {
    return `"${p.text}"${p.right === undefined ? '' : ` -> "${p.right}"`}${p.note ? ` (${p.note})` : ''}`
  }
  return p.note ?? `matches "${matched}"`
}

// A pattern's id in the sandbox: its place in the file and the regex it
// compiled to, so two patterns with the same text stay apart and a pattern
// skipped as a runaway is the same one on every entry. The compiled regex
// rather than the text as written, because the skip belongs to what ran: a
// literal compiles to a different regex for each locale's casing, and a find
// edited to turn ignoreCase on in a TUI session is a new regex, which the old
// skip would otherwise keep silent for the rest of the process. The index
// stays first, where labelsOf reads it. The label is what the person reads.
const patternId = (index: number, re: RegExp) => `${index}:${re.flags}:${re.source}`
const patternLabel = (p: CustomPattern) => p.note ?? p.find ?? p.text ?? ''

const SKIP_PREFIX = 'locale rule skipped: '

/**
 * The notice that a regex from the rules file ran away on this entry, for a
 * pattern and for sentenceEnd alike. One builder, because isSkipFinding finds
 * the notice by its prefix: the sentence-end check once wrote the prefix as
 * its own literal, and the two agreed only until one of them was reworded.
 */
export function skipFinding(label: string): Finding {
  return { rule: CUSTOM_RULE, severity: 'suspect', message: `${SKIP_PREFIX}${label} took longer than ${PATTERN_BUDGET_MS} ms` }
}

/**
 * Whether a finding is the notice that a locale pattern ran away on this
 * entry. It speaks of the rules file, not of the text it was found on, so a
 * caller weighing a text, the model's fix or a draft, leaves it out.
 */
export function isSkipFinding(f: Finding): boolean {
  return f.rule === CUSTOM_RULE && f.message.startsWith(SKIP_PREFIX)
}

function labelsOf(patterns: readonly CustomPattern[]): (id: string) => string {
  return (id) => {
    const index = Number(id.slice(0, id.indexOf(':')))
    const p = patterns[index]
    return p ? patternLabel(p) : id
  }
}

/**
 * Findings for the hint and error patterns of a locale's rules file.
 *
 * A hint is a suspect: it reaches the model as an automated check with the
 * person's note, and the model decides in context. An error is proof, so the
 * entry is condemned through the ordinary path. Fix patterns are not reported
 * here; the repair step has already applied them.
 *
 * Every regex runs in the sandbox, in one call per entry. A regular expression
 * is tried twice per form: as typed, and with both the pattern and the
 * translation in NFC. A literal already finds every encoding, but a regular
 * expression cannot be expanded letter by letter without parsing it, so for a
 * finding both sides are normalised and compared again. A finding needs no
 * position in the original, which is why this is enough here and not for a
 * fix: a fix written as a regular expression matches the translation as typed,
 * and the documentation says so. Tried after the raw match, not instead of it,
 * so a pattern that names a code point with an escape such as \u095C still
 * finds it where the contributor typed it.
 *
 * A pattern that runs past the budget on this entry is reported here, once, as
 * a suspect: the person learns which entry it choked on, and the run summary
 * names it once more. Every later entry runs without it.
 */
export function customFindings(entry: Text, patterns: readonly CustomPattern[], locale: Locale): Finding[] {
  const ops: RegexOp[] = []
  const asked: { p: CustomPattern; id: string; wasSkipped: boolean }[] = []
  const forms = entry.msgstr.filter(translated)
  patterns.forEach((p, index) => {
    if (p.level === 'fix' || !applies(p, entry) || forms.length === 0) return
    const re = regexOf(p, locale)
    const id = patternId(index, re)
    asked.push({ p, id, wasSkipped: skippedFor(id) })
    for (const text of forms) {
      ops.push({ kind: 'exec', id, source: re.source, flags: re.flags, text })
      if (p.find !== undefined) ops.push({ kind: 'exec', id, source: p.find, flags: re.flags, text, normalise: true })
    }
  })
  if (ops.length === 0) return []
  const results = runRegexOps(ops, labelsOf(patterns))
  const findings: Finding[] = []
  for (const { p, id, wasSkipped } of asked) {
    // Results come back in op order, so the first match is the first form's,
    // raw before normalised, exactly as the in-thread loop found it.
    const match = results.find((r) => r.id === id && typeof r.match === 'string')?.match
    if (typeof match === 'string') {
      findings.push({ rule: CUSTOM_RULE, severity: p.level === 'error' ? 'error' : 'suspect', message: message(p, match) })
    } else if (!wasSkipped && skippedFor(id)) {
      findings.push(skipFinding(patternLabel(p)))
    }
  }
  return findings
}

/**
 * The fix patterns applied to every translated form, with the notes of the
 * ones that changed something; undefined when none did.
 *
 * A literal replacement keeps the capital of what it replaced, so "Önizleme"
 * becomes "Ön izleme" at the start of a label. A replacement that would leave
 * a form empty is not applied: that destroys a translation rather than
 * repairing it.
 *
 * One sandbox call per pattern, with every form in it: each fix applies to
 * what the one before it left, so the patterns cannot share a call, and fix
 * patterns are few. A pattern skipped as a runaway changes nothing; the run
 * summary names it.
 */
export function applyFixPatterns(
  entry: Text,
  patterns: readonly CustomPattern[],
  locale: Locale,
): { forms: string[]; notes: string[] } | undefined {
  let forms = entry.msgstr
  const notes: string[] = []
  const label = labelsOf(patterns)
  patterns.forEach((p, index) => {
    if (p.level !== 'fix' || p.replace === undefined || !applies(p, entry)) return
    const re = regexOf(p, locale)
    const id = patternId(index, re)
    const at = forms.flatMap((form, i) => (translated(form) ? [i] : []))
    if (at.length === 0) return
    const ops: RegexOp[] = at.map((i) => ({
      kind: 'replace',
      id,
      source: re.source,
      flags: re.flags,
      text: forms[i]!,
      replacement: p.replace!,
      ...(p.text === undefined ? {} : { capitaliseTag: intlTag(locale) }),
    }))
    const results = runRegexOps(ops, label)
    // All or nothing: a pattern that hung yields no result for any form.
    if (results.length !== ops.length) return
    let changed = false
    const next = [...forms]
    at.forEach((i, k) => {
      const text = results[k]!.text
      if (text === undefined || text === forms[i] || !translated(text)) return
      next[i] = text
      changed = true
    })
    if (!changed) return
    forms = next
    notes.push(p.note ?? `replaced ${p.text ?? p.find} with "${p.replace}"`)
  })
  return notes.length > 0 ? { forms, notes } : undefined
}
