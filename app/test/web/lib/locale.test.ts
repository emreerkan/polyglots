import { expect, it } from 'vitest'
import { languageTagOf, localeName } from '../../../web/lib/locale.js'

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
