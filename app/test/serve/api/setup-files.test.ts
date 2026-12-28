import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { checkCatalogue } from '../../../src/serve/api/setup-files.js'
import { problemOf } from '../../../src/serve/api/setup-works.js'

// Which catalogues are for the locale. The headers are those that
// translate.wordpress.org wrote into exports of hello-dolly on 2026-12-28.

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'polyglots-check-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const header = (...languages: string[]) => `msgid ""\nmsgstr ""\n${languages.map((one) => `"Language: ${one}\\n"\n`).join('')}"Content-Type: text/plain; charset=UTF-8\\n"\n\n`
const entry = (n: number) => `msgid "Save ${n}"\nmsgstr "x"\n\n`
async function verdict(text: string, locale: string): Promise<string> {
  const path = join(dir, 'a.po')
  writeFileSync(path, text)
  return checkCatalogue(path, locale).then(() => 'taken', problemOf)
}

it.each([
  ['ja_JP', 'ja'], ['uk_UA', 'uk'], ['el_GR', 'el'], ['vi_VN', 'vi'], ['ca', 'ca-val'], ['pt_BR', 'pt-br'], ['tr', 'tr'],
  // As WordPress and other programs write it.
  ['tr_TR', 'tr'], ['ja', 'ja'], ['de_DE', 'de'], ['de', 'de/formal'], ['ja-jp', 'ja'],
])('takes a catalogue in %s for %s', async (language, locale) => {
  expect(await verdict(header(language) + entry(1), locale)).toBe('taken')
})

it.each([['pt_BR', 'pt'], ['de', 'tr'], ['ja_JP', 'tr'], ['uk_UA', 'ja'], ['tr', 'ja']])('refuses one in %s for %s, as another language', async (language, locale) => {
  expect(await verdict(header(language) + entry(1), locale)).toBe('other-locale')
})

it('takes a catalogue with no language for Montenegrin alone, whose exports have none', async () => {
  expect(await verdict(header() + entry(1), 'me')).toBe('taken')
  expect(await verdict(header() + entry(1), 'tr')).toBe('no-locale')
  expect(await verdict(entry(1), 'me')).toBe('no-locale')
  expect(await verdict(header('de') + entry(1), 'me')).toBe('other-locale')
})

const MANY = Array.from({ length: 5000 }, (_, i) => entry(i)).join('')
it.each([
  ['names two languages', header('tr', 'de') + entry(1)],
  ['has two headers', header('tr') + entry(1) + header('de') + entry(2)],
  ['has two headers far apart', header('tr') + MANY + header('de') + entry(1)],
  ['has two headers and the line ends of Windows', (header('tr') + entry(1) + header('de')).replaceAll('\n', '\r\n')],
])('refuses one that %s', async (_what, text) => {
  expect(await verdict(text, 'tr')).toBe('no-locale')
})

it('does not take a long text, which begins with an empty line, for a second header', async () => {
  expect(await verdict(`${header('tr')}msgid ""\n"A long "\n"text"\nmsgstr ""\n"Uzun "\n"metin"\n\n${MANY}`, 'tr')).toBe('taken')
})

// The scan goes by pieces, and a header can lie across the end of one.
it('finds a second header wherever a piece of the file ends', async () => {
  const start = header('tr')
  for (let at = 64 * 1024 - 14; at <= 64 * 1024 + 2; at++) {
    const filler = `# ${'x'.repeat(at - start.length - 3)}\n`
    expect(await verdict(start + filler + header('de'), 'tr')).toBe('no-locale')
  }
})
