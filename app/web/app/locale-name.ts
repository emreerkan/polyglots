/**
 * A locale in its own language, "Türkçe" for tr_TR, or undefined when the
 * browser does not know it. WordPress has locales that no list of languages
 * has, and codes of its own.
 */
export function localeName(locale: string): string | undefined {
  // nl/formal and de_DE_formal are the language with another tone.
  const tag = locale.replace(/[/@].*$|_(in)?formal$/i, '').replaceAll('_', '-')
  try {
    const language = new Intl.Locale(tag).language
    const name = new Intl.DisplayNames([tag], { type: 'language', fallback: 'none' }).of(language)
    return name === undefined ? undefined : name.charAt(0).toLocaleUpperCase(tag) + name.slice(1)
  } catch {
    return undefined
  }
}
