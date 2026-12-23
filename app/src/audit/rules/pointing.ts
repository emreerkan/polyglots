// Harakat and tatweel, which Arabic script writes or leaves out as the writer
// pleases: the ar glossary stores "مُكوِّن" for block, approved translations
// write the same word with other marks or none, and the rule reported "block"
// missing from 417 approved core strings that use it. Taken out only where a
// translation is searched for a glossary term, not in comparable(), which also
// decides whether two translations are the same wording for the memory and for
// consistency. Named one by one rather than as every combining mark, which
// would take the virama and vowel signs out of Devanagari, where they are
// spelling: "बलक" is not "ब्लॉक".
const ARABIC_POINTING = /[\u0640\u064B-\u0652\u0670]/g

// In a module without imports because the rules file schema measures a
// glossary form with it, and the rules builder bundles that schema for the
// browser.
export function withoutPointing(value: string): string {
  return value.replace(ARABIC_POINTING, '')
}
