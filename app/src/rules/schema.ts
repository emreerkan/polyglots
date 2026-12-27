import { z } from 'zod'
import { dateFormatProblems, isDateFormat, normaliseFormat, type DateTimeRules } from '../audit/rules/date-format.js'
import type { NameRules } from '../audit/rules/name-order.js'
import { withoutPointing } from '../audit/rules/pointing.js'
import { BUILT_IN_RULES } from './names.js'

export const GUIDANCE_LIMIT = 1500

// The highest rules-file schema this polyglots understands. A file written for
// a newer one is refused with "update polyglots" rather than read in part: a
// review run on half-understood rules looks like a review and is not one.
//
// Raising MAX_SCHEMA is the rule for any new key, a key removed, a key whose
// meaning changes, and a new name accepted in rules.enable. That last one is
// easy to miss: an older polyglots rejects an unknown rule name without any key
// changing, so a new rule name is a schema change too, and the number is what
// lets the older app say why instead of naming the rule as a typo.
export const MAX_SCHEMA = 5
export const CAPITALIZATION_LIMIT = 2500
export const REGISTER_LIMIT = 500
export const SENTENCE_REGEX_LIMIT = 1000
// The floor the glossary check puts on a wording: anything shorter would be
// found at the start of almost any word.
export const GLOSSARY_FORM_MIN = 3

// Keys a file may use only when it says schema: 2. Accepting them silently
// under schema 1 would let a file that an older polyglots refuses for an
// unknown key pass here unannounced, and the person sharing it would never
// learn that it needs a declaration to travel.
export const SCHEMA_2_KEYS = ['capitalization', 'register', 'formality', 'sentenceEnd'] as const
// The same for schema 3, and for the rule names it added: polyglots 1.1
// refuses date-format in rules.enable or rules.disable as an unknown rule.
export const SCHEMA_3_KEYS = ['dateTime', 'names'] as const
export const SCHEMA_3_RULES: readonly string[] = ['date-format', 'name-order']
// And for schema 4.
export const SCHEMA_4_KEYS = ['glossaryForms'] as const
// And for schema 5.
export const SCHEMA_5_KEYS = ['existingTranslations'] as const

export type { DateTimeRules, NameRules }

export type PatternLevel = 'hint' | 'error' | 'fix'

/**
 * One custom check, in the form the rule engine runs. A `mistakes` entry from
 * the file arrives here as a `hint` pattern with `right` kept for its message.
 */
export interface CustomPattern {
  // Which section of the file it was written in. A mistake is reported as
  // wrong -> right; a pattern by its note.
  kind: 'mistake' | 'pattern'
  text?: string
  find?: string
  ignoreCase: boolean
  replace?: string
  // The suggested wording of a common mistake, shown in its finding.
  right?: string
  level: PatternLevel
  // Both are plain text matched with a locale-aware includes, never a regex,
  // so neither needs the sandbox. When both are set, both must hold.
  whenSource?: string
  whenNotSource?: string
  note?: string
}

/**
 * How a language marks the end of a sentence, for the punctuation rule. The
 * strings are regex sources; consumers compile them with flag u, the flag they
 * were validated under.
 */
export interface SentenceEndRules {
  // Extra ways a translation can answer a source that ends a sentence. Only
  // ever consulted in that direction.
  answers?: { text: string; source?: string }[]
  // The language writes no final mark, so a missing one is not reported.
  unmarked?: true
  // A final mark that looks like a stop and is not one.
  notEnding?: string
}

export interface LocaleRules {
  // 1 when the file does not say. Kept out of the fingerprint: two files that
  // differ only in the number mean the same rules.
  schema: number
  rules?: { enable: string[]; disable: string[] }
  glossaryStemRatio?: number
  properNouns?: { always?: string[]; dateOnly?: string[] }
  patterns: CustomPattern[]
  guidance?: string
  // Ends in a newline after normalisation, whichever block scalar wrote it.
  capitalization?: string
  register?: { audit?: string; translate?: string }
  formality?: 'formal' | 'informal'
  sentenceEnd?: SentenceEndRules
  dateTime?: DateTimeRules
  names?: NameRules
  // Other forms of a glossary translation that count as using it.
  glossaryForms?: Record<string, string[]>
  // Set when the locale's approved strings are not reliable. See
  // trustsExisting in rules/guidance.ts for what it changes.
  existingTranslations?: 'review'
}

const ruleName = z.string().superRefine((name, ctx) => {
  if (!(BUILT_IN_RULES as readonly string[]).includes(name)) {
    ctx.addIssue({ code: 'custom', message: `"${name}" is not a built-in rule. Valid names: ${BUILT_IN_RULES.join(', ')}` })
  }
})

const compiles = (source: string) => {
  try {
    new RegExp(source, 'u')
    return true
  } catch {
    return false
  }
}

const regex = z
  .string()
  .min(1)
  .max(SENTENCE_REGEX_LIMIT, { message: `is longer than ${SENTENCE_REGEX_LIMIT} characters` })
  .refine(compiles, { message: 'is not a valid regular expression' })
// min(1) counts spaces, and these two are not trimmed the way guidance is: a
// register of three spaces would replace the default register line with a
// blank one and move the fingerprint, and nothing would say so. Refused with
// a message that names the key instead.
const notBlank = (s: string) => s.trim().length > 0
const registerLine = z
  .string()
  .refine(notBlank, { message: 'is empty' })
  .max(REGISTER_LIMIT, { message: `is longer than ${REGISTER_LIMIT} characters` })

// The formats a locale suggests for common English ones. Every key must be a
// format and every value one the date-format rule passes against its key and
// against the file's own clock and order: a suggestion the review then reports
// would teach contributors the wrong answer with the tool's authority.
const dateTime = z
  .object({
    clock: z.enum(['12h', '24h']).optional(),
    order: z.enum(['dmy', 'mdy', 'ymd']).optional(),
    formats: z.record(z.string(), z.string()).optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    const seen = new Set<string>()
    for (const [key, value] of Object.entries(d.formats ?? {})) {
      const at = ['formats', key]
      const normal = normaliseFormat(key).trim()
      if (seen.has(normal)) {
        ctx.addIssue({ code: 'custom', path: at, message: 'is listed twice once a no-break space is read as a space' })
        continue
      }
      seen.add(normal)
      if (!isDateFormat(key, 'date format')) {
        ctx.addIssue({ code: 'custom', path: at, message: 'is not a PHP date format' })
        continue
      }
      const problems = dateFormatProblems(key, value, { ...(d.clock ? { clock: d.clock } : {}), ...(d.order ? { order: d.order } : {}) })
      if (problems.length > 0) ctx.addIssue({ code: 'custom', path: at, message: `suggests "${value}", which the date-format check reports: ${problems[0]!.message}` })
    }
  })

// Measured as the glossary check compares it, so neither edge spaces nor marks
// that check ignores can make a short form long enough.
const glossaryForm = z.string().superRefine((form, ctx) => {
  if ([...withoutPointing(form.trim().normalize('NFC'))].length < GLOSSARY_FORM_MIN) {
    ctx.addIssue({ code: 'custom', message: `"${form}" is shorter than ${GLOSSARY_FORM_MIN} letters` })
  }
})

const mistake = z
  .object({
    wrong: z.string().min(1),
    right: z.string().optional(),
    note: z.string().optional(),
  })
  .strict()

const pattern = z
  .object({
    text: z.string().min(1).optional(),
    find: z.string().min(1).refine(compiles, { message: 'is not a valid regular expression' }).optional(),
    ignoreCase: z.boolean().optional(),
    replace: z.string().optional(),
    level: z.enum(['hint', 'error', 'fix']).optional(),
    // notSource exists for the wording that is right unless the English
    // says otherwise: es "blog" is "sitio", except where the source itself
    // says blog. Without it the only way to say that was a regex lookahead
    // over the target, which cannot see the source at all.
    when: z
      .object({ source: z.string().min(1).optional(), notSource: z.string().min(1).optional() })
      .strict()
      .refine((w) => w.source !== undefined || w.notSource !== undefined, { message: 'needs source or notSource' })
      .optional(),
    note: z.string().optional(),
  })
  .strict()
  .superRefine((p, ctx) => {
    if ((p.text === undefined) === (p.find === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'needs exactly one of "text" or "find"' })
    }
    if (p.level === 'fix' && p.replace === undefined) {
      ctx.addIssue({ code: 'custom', path: ['replace'], message: 'is required when level is fix' })
    }
  })

export const localeRulesSchema = z
  .object({
    rules: z
      .object({ enable: z.array(ruleName).default([]), disable: z.array(ruleName).default([]) })
      .strict()
      .optional(),
    glossaryStemRatio: z.number().gt(0).max(1).optional(),
    properNouns: z
      .object({ always: z.array(z.string()).optional(), dateOnly: z.array(z.string()).optional() })
      .strict()
      .optional(),
    mistakes: z.array(mistake).default([]),
    patterns: z.array(pattern).default([]),
    guidance: z.string().max(GUIDANCE_LIMIT, { message: `is longer than ${GUIDANCE_LIMIT} characters` }).optional(),
    // The loader has already refused anything but a whole number from 1 to
    // MAX_SCHEMA, with its own wording; this is the type, not the message.
    schema: z.number().int().min(1).max(MAX_SCHEMA).optional(),
    capitalization: z
      .string()
      .refine(notBlank, { message: 'is empty' })
      // Measured as normalisation will leave it, less the final newline. On
      // the raw string a | block's kept newline counted, so 2500 characters
      // under | were refused and the same text under |- was not, and rules
      // check, which counts without the newline, disagreed with both.
      .refine((s) => s.trimEnd().length <= CAPITALIZATION_LIMIT, {
        message: `is longer than ${CAPITALIZATION_LIMIT} characters`,
      })
      .optional(),
    register: z
      .union([registerLine, z.object({ audit: registerLine.optional(), translate: registerLine.optional() }).strict()])
      .optional(),
    formality: z.enum(['formal', 'informal']).optional(),
    sentenceEnd: z
      .object({
        answers: z.array(z.object({ text: regex, source: regex.optional() }).strict()).optional(),
        unmarked: z.literal(true).optional(),
        notEnding: regex.optional(),
      })
      .strict()
      .optional(),
    dateTime: dateTime.optional(),
    // Only the order, on purpose: a patronymic, a single name field or a
    // calling name are real, but none of them is something a translation can
    // get wrong on its own, and a key that ships cannot change its shape
    // without a new schema. More can be added beside order later.
    names: z.object({ order: z.enum(['given-first', 'family-first']) }).strict().optional(),
    glossaryForms: z.record(z.string().refine(notBlank, { message: 'is empty' }), z.array(glossaryForm)).optional(),
    // One value, on purpose: trusting them is the key left out. A word for the
    // default would make a file need schema 5 to say what every older
    // polyglots does without being told.
    existingTranslations: z.literal('review').optional(),
  })
  .strict()
  .superRefine((raw, ctx) => {
    const declared = raw.schema ?? 1
    if (declared >= 5) return
    for (const key of SCHEMA_5_KEYS) {
      if (raw[key] !== undefined) ctx.addIssue({ code: 'custom', path: [key], message: 'needs schema: 5 at the top of the file' })
    }
    if (declared >= 4) return
    for (const key of SCHEMA_4_KEYS) {
      if (raw[key] !== undefined) ctx.addIssue({ code: 'custom', path: [key], message: 'needs schema: 4 at the top of the file' })
    }
    if (declared >= 3) return
    for (const key of SCHEMA_3_KEYS) {
      if (raw[key] !== undefined) ctx.addIssue({ code: 'custom', path: [key], message: 'needs schema: 3 at the top of the file' })
    }
    for (const list of ['enable', 'disable'] as const) {
      raw.rules?.[list].forEach((name, i) => {
        if (SCHEMA_3_RULES.includes(name)) ctx.addIssue({ code: 'custom', path: ['rules', list, i], message: 'needs schema: 3 at the top of the file' })
      })
    }
    if (declared >= 2) return
    for (const key of SCHEMA_2_KEYS) {
      if (raw[key] !== undefined) ctx.addIssue({ code: 'custom', path: [key], message: 'needs schema: 2 at the top of the file' })
    }
    // Not a top-level key, so not in SCHEMA_2_KEYS, but the same reasoning:
    // an older polyglots refuses it as an unknown key inside when.
    raw.patterns.forEach((p, i) => {
      if (p.when?.notSource !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['patterns', i, 'when', 'notSource'], message: 'needs schema: 2 at the top of the file' })
      }
    })
  })

export type RawLocaleRules = z.infer<typeof localeRulesSchema>

// Mistakes and patterns become one list, mistakes first, in the order written.
// Optional fields are only set when present, which keeps the normalised value
// (and so its fingerprint) free of keys the person never wrote.
export function normalise(raw: RawLocaleRules): LocaleRules {
  const patterns: CustomPattern[] = [
    ...raw.mistakes.map((m) => ({
      kind: 'mistake' as const,
      text: m.wrong,
      replace: undefined,
      ...(m.right === undefined ? {} : { right: m.right }),
      level: 'hint' as const,
      ignoreCase: true,
      ...(m.note === undefined ? {} : { note: m.note }),
    })),
    ...raw.patterns.map((p) => ({
      kind: 'pattern' as const,
      ...(p.text === undefined ? {} : { text: p.text }),
      ...(p.find === undefined ? {} : { find: p.find }),
      ...(p.replace === undefined ? {} : { replace: p.replace }),
      level: p.level ?? 'hint',
      // A literal is always matched case-insensitively; only a regex opts in.
      ignoreCase: p.text !== undefined ? true : (p.ignoreCase ?? false),
      ...(p.when?.source === undefined ? {} : { whenSource: p.when.source }),
      ...(p.when?.notSource === undefined ? {} : { whenNotSource: p.when.notSource }),
      ...(p.note === undefined ? {} : { note: p.note }),
    })),
  ]
  const guidance = raw.guidance?.trim()
  // A | block keeps the final newline, a |- block drops it and a |+ block
  // keeps every trailing newline. The prompt is built as though the text ends
  // in exactly one, as the packs' text did, so the three spellings must not
  // render different prompts or hash differently. Trailing spaces on the last
  // line go too, as the rules builder already drops them.
  const capitalization = raw.capitalization === undefined ? undefined : `${raw.capitalization.trimEnd()}\n`
  // An object that sets neither side, or no part of sentenceEnd, is read as
  // the key left out. The file is still valid, and refusing it would fail a
  // file for saying nothing; but kept as {}, it counted as set, so a file that
  // changes nothing had a fingerprint and re-reviewed the locale once, and
  // the punctuation rule built a sentence-end style that did nothing.
  const someKey = <T extends object>(o: T | undefined) => (o !== undefined && Object.keys(o).length > 0 ? o : undefined)
  const register =
    raw.register === undefined
      ? undefined
      : typeof raw.register === 'string'
        ? { audit: raw.register, translate: raw.register }
        : someKey({
            ...(raw.register.audit === undefined ? {} : { audit: raw.register.audit }),
            ...(raw.register.translate === undefined ? {} : { translate: raw.register.translate }),
          })
  const sentenceEnd =
    raw.sentenceEnd === undefined
      ? undefined
      : someKey({
          ...(raw.sentenceEnd.answers === undefined || raw.sentenceEnd.answers.length === 0
            ? {}
            : {
                answers: raw.sentenceEnd.answers.map((a) => ({
                  text: a.text,
                  ...(a.source === undefined ? {} : { source: a.source }),
                })),
              }),
          ...(raw.sentenceEnd.unmarked === undefined ? {} : { unmarked: raw.sentenceEnd.unmarked }),
          ...(raw.sentenceEnd.notEnding === undefined ? {} : { notEnding: raw.sentenceEnd.notEnding }),
        })
  // Keys are stored as the rule matches them, with an ordinary space for
  // core's no-break one, so the lookup needs no second normalisation.
  const formats =
    raw.dateTime?.formats === undefined ? undefined : someKey(Object.fromEntries(Object.entries(raw.dateTime.formats).map(([k, v]) => [normaliseFormat(k).trim(), v])))
  const dateTimeRules =
    raw.dateTime === undefined
      ? undefined
      : someKey({
          ...(raw.dateTime.clock === undefined ? {} : { clock: raw.dateTime.clock }),
          ...(raw.dateTime.order === undefined ? {} : { order: raw.dateTime.order }),
          ...(formats === undefined ? {} : { formats }),
        })
  const glossaryForms =
    raw.glossaryForms === undefined
      ? undefined
      : someKey(
          Object.fromEntries(
            Object.entries(raw.glossaryForms)
              .filter(([, forms]) => forms.length > 0)
              .map(([wording, forms]) => [wording.trim(), forms.map((f) => f.trim())]),
          ),
        )
  return {
    schema: raw.schema ?? 1,
    ...(raw.rules === undefined ? {} : { rules: raw.rules }),
    ...(raw.glossaryStemRatio === undefined ? {} : { glossaryStemRatio: raw.glossaryStemRatio }),
    ...(raw.properNouns === undefined ? {} : { properNouns: raw.properNouns }),
    patterns,
    ...(guidance ? { guidance } : {}),
    ...(capitalization === undefined ? {} : { capitalization }),
    ...(register === undefined ? {} : { register }),
    ...(raw.formality === undefined ? {} : { formality: raw.formality }),
    ...(sentenceEnd === undefined ? {} : { sentenceEnd }),
    ...(dateTimeRules === undefined ? {} : { dateTime: dateTimeRules }),
    ...(raw.names === undefined ? {} : { names: { order: raw.names.order } }),
    ...(glossaryForms === undefined ? {} : { glossaryForms }),
    ...(raw.existingTranslations === undefined ? {} : { existingTranslations: raw.existingTranslations }),
  }
}
