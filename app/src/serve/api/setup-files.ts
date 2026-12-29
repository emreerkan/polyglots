import { GlossaryCsvError, readGlossaryCsv } from '../../glossary/csv.js'
import { catalogueProblem, headOf, languageProblem, type LanguageProblem } from '../../po/language.js'
import type { Locale } from '../../types.js'
import { resolveLocale } from '../../wporg/locales.js'
import { SetupFailure } from './setup-works.js'

// Which language a file of the person's is for, before anything of it is read
// into the memory or the glossary, in the words that the page has for it.
//
// The import of a memory refuses the same catalogues by the same check. It is
// asked here first because the page tells the reasons apart, and the import
// answers from a process of its own with one sentence.

function refuse(found: LanguageProblem | undefined): void {
  if (found === undefined) return
  // The page has one sentence for a file that does not say its language.
  throw new SetupFailure(found.problem === 'no-header' ? 'no-locale' : found.problem, found.reason)
}

/** Refuses a catalogue that is for another language, or does not say for which. */
export async function checkCatalogue(path: string, locale: Locale): Promise<void> {
  refuse(await catalogueProblem(path, locale))
}

/** Refuses a glossary for another language. A header that names none is let through: its terms can be discarded again in the glossary editor. */
export async function checkCsv(path: string, locale: Locale): Promise<void> {
  const [header = ''] = (await headOf(path)).split(/\r?\n/)
  try {
    const { headerLocale } = readGlossaryCsv(header)
    if (resolveLocale(headerLocale) !== undefined) refuse(languageProblem(headerLocale, locale))
  } catch (err) {
    throw err instanceof GlossaryCsvError ? new SetupFailure('unreadable', err.message) : err
  }
}
