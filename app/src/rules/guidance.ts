import { dateTimeInstruction } from '../audit/rules/date-format.js'
import { nameOrderInstruction } from '../audit/rules/name-order.js'
import type { Locale } from '../types.js'
import { loadLocaleRules } from './load.js'

/**
 * The locale file's guidance as a prompt section, or an empty string.
 *
 * Empty rather than an empty heading when there is none, so a locale without
 * a file gets a prompt identical to before, and so the same configHash and
 * every cached verdict. Placed in the fixed part of each prompt, after the
 * standards and before the entries, so a provider that caches a prompt's
 * opening still can.
 */
export function guidanceSection(locale: Locale): string {
  const guidance = loadLocaleRules(locale)?.guidance
  return guidance ? `\nThe locale team's own guidance:\n${guidance}\n` : ''
}

/**
 * Whether the locale's approved translations settle anything on their own.
 *
 * True unless the rules file says existingTranslations: review, which a team
 * writes when bad strings were approved in the past. The memory and WordPress
 * core then hold evidence rather than answers: translate gives a match to the
 * reviewer as a draft, review neither approves nor repairs from one, and both
 * prompts stop calling them approved. Asked here rather than by dropping the
 * memory altogether, because most of its rows are still right, and a model
 * that sees them drafts closer to what the locale writes.
 */
export function trustsExisting(locale: Locale): boolean {
  return loadLocaleRules(locale)?.existingTranslations !== 'review'
}

/** The locale file's dateTime as a prompt line; see dateTimeInstruction. */
export function dateTimeLine(locale: Locale, language: string): string {
  return dateTimeInstruction(loadLocaleRules(locale)?.dateTime, language)
}

/**
 * The locale file's names as a prompt line; see nameOrderInstruction. Empty
 * for a locale that writes the given name first, as English does: telling a
 * model to keep the order it would keep anyway only lengthens every prompt.
 */
export function nameOrderLine(locale: Locale, language: string): string {
  return nameOrderInstruction(loadLocaleRules(locale)?.names, language)
}
