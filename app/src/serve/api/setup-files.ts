import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { GlossaryCsvError, readGlossaryCsv } from '../../glossary/csv.js'
import { decodeXml } from '../../tmx/parse.js'
import type { Locale } from '../../types.js'
import { poCodeOf, resolveLocale, splitLocale, WPORG_LOCALES } from '../../wporg/locales.js'
import { SetupFailure } from './setup-works.js'

// Which language a file of the person's is for, before anything of it is read
// into the memory or the glossary.
//
// The commands say when it is another than the locale and go on, for a person
// who typed the locale beside the file. Here nobody did, and what is once in
// the memory is not taken out again, so such a file is refused.
//
// Not by the parsers of the import: those take seconds for a large file, and
// this runs in the server.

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

const sameCode = (a: string, b: string): boolean => a.replaceAll('-', '_').toLowerCase() === b.replaceAll('-', '_').toLowerCase()

/** The locale that a file names: as WordPress or a slug has it, or as translate.wordpress.org writes it into an export, "ja_JP" for ja. */
const localeNamed = (language: string): Locale | undefined =>
  resolveLocale(language)?.id ?? WPORG_LOCALES.find(({ slug }) => sameCode(poCodeOf(slug) ?? '', language))?.slug

function check(language: string, locale: Locale): void {
  if (language === '') throw new SetupFailure('no-locale', 'it names no language')
  // First of all what an export of this very locale says. That can be the name
  // of another one: those of ca-val say "ca".
  const own = poCodeOf(locale)
  if (own !== undefined && sameCode(own, language)) return
  const named = localeNamed(language)
  if (named === undefined) throw new SetupFailure('no-locale', 'it names no language that is known')
  if (splitLocale(named).slug !== splitLocale(locale).slug) throw new SetupFailure('other-locale', `it is for ${named}, not ${locale}`)
}

/** Every Language that a catalogue names in its header, which is its first entry. Undefined when it has no header there. */
function languagesOf(head: string): string[] | undefined {
  const lines = head.split(/\r?\n/)
  const first = lines.findIndex((line) => /^msgid\s/.test(line))
  const next = lines.findIndex((line, i) => i > first && /^(msgid|msgctxt)\s/.test(line))
  const entry = lines.slice(first, next === -1 ? undefined : next)
  // The header is the translation of the empty string.
  const translation = entry.findIndex((line) => /^msgstr\s/.test(line))
  const quoted = (part: string[]): string => part.map((line) => /"(.*)"\s*$/.exec(line)?.[1] ?? '').join('')
  if (translation === -1 || quoted(entry.slice(0, translation)) !== '') return undefined
  return quoted(entry.slice(translation))
    .split('\\n')
    .flatMap((line) => /^\s*Language:\s*(.*?)\s*$/i.exec(line)?.[1] ?? [])
}

// An empty msgid with its msgstr right after it. A long text begins with an
// empty line too, and has more of them before the msgstr.
const HEADER = /^[ \t]*msgid[ \t]*""[ \t]*\r?\n[ \t]*msgstr\b/gm
// More than a HEADER can have before its last letter.
const OVERLAP = 100

/**
 * How many headers a catalogue has. Two catalogues that were put into one file
 * have two, and the first says nothing of what follows the second. The whole
 * file is read for it, piece by piece, so the server goes on meanwhile.
 */
async function headersIn(path: string): Promise<number> {
  let count = 0
  let rest = ''
  for await (const piece of createReadStream(path, 'latin1') as AsyncIterable<string>) {
    const text = rest + piece
    let end = 0
    for (const found of text.matchAll(HEADER)) {
      count += 1
      end = found.index + found[0].length
    }
    // From the beginning of a line, and not what was counted. Of a very long
    // line only the end, or a file that is one line would be read again with
    // every piece. The mark says that no line begins there.
    const from = Math.max(end, text.lastIndexOf('\n', text.length - OVERLAP))
    rest = text.length - from <= 2 * OVERLAP ? text.slice(from) : `|${text.slice(-OVERLAP)}`
  }
  return count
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
  const languages = languagesOf(head)
  if (languages === undefined) throw new SetupFailure('no-locale', 'it has no header')
  if (languages.length > 1) throw new SetupFailure('no-locale', 'it names more than one language')
  if ((await headersIn(path)) !== 1) throw new SetupFailure('no-locale', 'it has more than one header')
  const [language = ''] = languages
  // The exports of Montenegrin have no Language, for want of a code.
  if (language === '' && poCodeOf(locale) === undefined) return
  check(language, locale)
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
