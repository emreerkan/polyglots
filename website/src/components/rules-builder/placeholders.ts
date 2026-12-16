// Example names for the two proper-noun fields, in the picked locale's own
// language: its country for "Always capitalized" and Monday for "Only inside a
// date". The page used to show Turkish examples whatever the locale, which
// reads as a hint that the field wants Turkish.
//
// Both come from the browser's Intl data rather than a table of our own, so
// every locale the browser can write gets them at no cost. A language it
// cannot write does not throw: Intl quietly formats in the browser's default
// language instead, which would put a Turkish visitor's weekday under an
// Arabic locale. So the language is checked first, and English stands in when
// the browser has no data for it.

export interface NounPlaceholders {
  always: string;
  dateOnly: string;
}

// A fixed Monday, formatted in UTC so the visitor's time zone cannot move it.
const MONDAY = new Date(Date.UTC(2024, 0, 1));
// Used when neither the locale code nor the language names a country.
const FALLBACK_REGION = 'CA';

/**
 * @param wp  the WordPress locale code, such as de_DE_formal; '' when none is picked
 * @param tag the locale's BCP 47 tag (intlTag), undefined when none is picked
 */
export function nounPlaceholders(wp: string, tag: string | undefined): NounPlaceholders {
  const language = tag !== undefined && Intl.DateTimeFormat.supportedLocalesOf([tag]).length > 0 ? tag : 'en';
  const region = regionOf(wp, tag) ?? FALLBACK_REGION;
  return {
    always: new Intl.DisplayNames([language], { type: 'region' }).of(region) ?? region,
    dateOnly: new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(MONDAY),
  };
}

// The country in the code (the DE of de_DE_formal) wins; a code without one,
// such as ja, takes the language's most likely country. That guess can be a
// region code like 001 (the world, for Esperanto), which is not a country.
function regionOf(wp: string, tag: string | undefined): string | undefined {
  const inCode = /_([A-Z]{2})(?:_|$)/.exec(wp)?.[1];
  if (inCode !== undefined) return inCode;
  if (tag === undefined) return undefined;
  try {
    const likely = new Intl.Locale(tag).maximize().region;
    return likely !== undefined && /^[A-Z]{2}$/.test(likely) ? likely : undefined;
  } catch {
    return undefined;
  }
}
