import type { LocaleInfo } from '../../src/serve/api-types.js'

// What a locale is to the browser. polyglots names one as
// translate.wordpress.org does, "pt-br" and "nl/formal", and WordPress itself
// writes "pt_BR" and "nl_NL_formal". Neither is a language tag, and some of
// them are in no list of languages.

/** The language tag of a locale, "pt-BR" for pt-br: for `lang`, or `translationLang` of an EntryList. Undefined when it has none. */
export function languageTagOf(locale: string): string | undefined {
  // nl/formal and de_DE_formal are the language with another tone.
  const tag = locale.replace(/[/@].*$|_(in)?formal$/i, '').replaceAll('_', '-')
  // Of one that is no tag as a whole, as ca-val, the language still is.
  for (const one of [tag, tag.split('-')[0]!]) {
    try {
      return new Intl.Locale(one).toString()
    } catch {
      // ignored: the next one, or none
    }
  }
  return undefined
}

/** A locale in its own language, "Türkçe" for tr, or undefined when the browser does not know it. */
export function localeName(locale: string): string | undefined {
  const tag = languageTagOf(locale)
  if (tag === undefined) return undefined
  const { language } = new Intl.Locale(tag)
  const name = new Intl.DisplayNames([tag], { type: 'language', fallback: 'none' }).of(language)
  return name === undefined ? undefined : name.charAt(0).toLocaleUpperCase(tag) + name.slice(1)
}

/** A locale as its own speakers call it, or in English where the browser does not know that. */
const ownNameOf = ({ id, name }: LocaleInfo): string => localeName(id) ?? name

/**
 * The locales for a ComboBox, each by the name its speakers give it. Several
 * can have one name, as the three kinds of Dutch have: those get WordPress's
 * code beside it, or the list would show the same line three times.
 */
export function localeOptions(locales: readonly LocaleInfo[]): Array<{ id: string; label: string; description: string }> {
  const times = new Map<string, number>()
  for (const locale of locales) times.set(ownNameOf(locale), (times.get(ownNameOf(locale)) ?? 0) + 1)
  return locales
    .map((locale) => {
      const { id, wp, name } = locale
      const own = ownNameOf(locale)
      return times.get(own) === 1 ? { id, label: own, description: `${name}, ${wp}` } : { id, label: `${own} (${wp})`, description: name }
    })
    .sort((a, b) => a.label.localeCompare(b.label))
}
