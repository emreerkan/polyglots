import { open } from 'node:fs/promises'
import { GlossaryCsvError, readGlossaryCsv } from '../../glossary/csv.js'
import { decodeXml } from '../../tmx/parse.js'
import type { Locale } from '../../types.js'
import { resolveLocale, splitLocale } from '../../wporg/locales.js'
import { SetupFailure } from './setup-works.js'

// Which language a file of the person's is for, before anything of it is read
// into the memory or the glossary.
//
// The commands say when it is another than the locale and go on, for a person
// who typed the locale beside the file. Here nobody did, and what is once in
// the memory is not taken out again, so such a file is refused.
//
// Only the beginning is read, and not by the parsers of the import: those take
// seconds for a large file, and this runs in the server.

const HEAD_BYTES = 64 * 1024

async function headOf(path: string): Promise<string> {
  const file = await open(path)
  try {
    const { bytesRead, buffer } = await file.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0)
    return decodeXml(buffer.subarray(0, bytesRead))
  } finally {
    await file.close()
  }
}

function check(language: string | undefined, locale: Locale): void {
  const named = language === undefined ? undefined : resolveLocale(language)
  if (named === undefined) throw new SetupFailure('no-locale')
  if (named.slug !== splitLocale(locale).slug) throw new SetupFailure('other-locale', `it is for ${named.id}, not ${locale}`)
}

/** The Language that a catalogue names in its header, which is its first entry. */
function languageOf(head: string): string | undefined {
  const lines = head.split(/\r?\n/)
  const first = lines.findIndex((line) => /^msgid\s/.test(line))
  const next = lines.findIndex((line, i) => i > first && /^(msgid|msgctxt)\s/.test(line))
  const entry = lines.slice(first, next === -1 ? undefined : next)
  // The header is the translation of the empty string.
  const translation = entry.findIndex((line) => /^msgstr\s/.test(line))
  const quoted = (part: string[]): string => part.map((line) => /"(.*)"\s*$/.exec(line)?.[1] ?? '').join('')
  if (translation === -1 || quoted(entry.slice(0, translation)) !== '') return undefined
  return /(?:^|\\n)Language:\s*(.*?)\s*(?:\\n|$)/i.exec(quoted(entry.slice(translation)))?.[1]
}

/**
 * Refuses a catalogue that is for another language, or does not say for which.
 *
 * By what is in the file and not by its name, as the import takes it: a
 * catalogue named .tmx is read as a catalogue. A real .tmx names the language
 * of each string, and the import takes the locale's alone.
 */
export async function checkCatalogue(path: string, locale: Locale): Promise<void> {
  const head = await headOf(path)
  if (head.includes('<tmx')) return
  if (!/^msgid\s/m.test(head)) throw new SetupFailure('unreadable', 'neither a .tmx nor a catalogue')
  check(languageOf(head), locale)
}

/** Refuses a glossary for another language. A header that names none is let through: its terms can be discarded again in the glossary editor. */
export async function checkCsv(path: string, locale: Locale): Promise<void> {
  const [header = ''] = (await headOf(path)).split(/\r?\n/)
  try {
    const { headerLocale } = readGlossaryCsv(header)
    if (resolveLocale(headerLocale) !== undefined) check(headerLocale, locale)
  } catch (err) {
    throw err instanceof GlossaryCsvError ? new SetupFailure('unreadable', err.message) : err
  }
}
