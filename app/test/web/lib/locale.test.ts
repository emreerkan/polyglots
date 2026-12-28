import { expect, it } from 'vitest'
import type { LocaleInfo } from '../../../src/serve/api-types.js'
import { languageTagOf, localeName, localeOptions } from '../../../web/lib/locale.js'

// The locales as translate.wordpress.org writes them, and as WordPress does.
it.each([
  ['tr', 'tr', 'Türkçe'],
  ['tr_TR', 'tr-TR', 'Türkçe'],
  ['pt-br', 'pt-BR', 'Português'],
  ['zh-cn', 'zh-CN', '中文'],
  ['nl/formal', 'nl', 'Nederlands'],
  ['de_DE_formal', 'de-DE', 'Deutsch'],
  // Not a language that a list knows, and no tag at all.
  ['art-xpirate', 'art-xpirate', undefined],
  ['ca-val', 'ca', 'Català'],
  ['', undefined, undefined],
])('%j is the language %s, %s', (locale, tag, name) => {
  expect([languageTagOf(locale), localeName(locale)]).toEqual([tag, name])
})

const LOCALES: LocaleInfo[] = [
  { id: 'tr', wp: 'tr_TR', name: 'Turkish' }, { id: 'nl', wp: 'nl_NL', name: 'Dutch' }, { id: 'nl/formal', wp: 'nl_NL_formal', name: 'Dutch (formal)' }, { id: 'de', wp: 'de_DE', name: 'German' },
]

it('tells those of one name apart, by the code of WordPress', () => {
  const options = localeOptions(LOCALES)
  expect(options).toContainEqual({ id: 'tr', label: 'Türkçe', description: 'Turkish, tr_TR' })
  expect(options.filter(({ id }) => id.startsWith('nl')).map(({ label }) => label)).toEqual(['Nederlands (nl_NL_formal)', 'Nederlands (nl_NL)'].sort((a, b) => a.localeCompare(b)))
  expect(new Set(options.map(({ label }) => label)).size).toBe(options.length)
})
