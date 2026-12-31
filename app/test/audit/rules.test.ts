import { describe, expect, it } from 'vitest'
import type { AuditEntry, GlossaryEntry } from '../../src/types.js'
import { buildRuleContext, glossaryAlternatives, glossaryMatches, runRules, termForms, tmKey, verbForms } from '../../src/audit/rules/index.js'
import { profileFor } from '../../src/audit/rules/profiles.js'
import { pluralDistribution } from '../../src/po/plural-forms.js'
import { useLocaleFixture } from '../locale-fixture.js'

// Almost everything here is Turkish, and polyglots ships no locale data: the
// Turkish rules come from the Turkish rules file, as they do for a reviewer.
useLocaleFixture('tr_TR.yaml')

const GLOSSARY: GlossaryEntry[] = [
  { locale: 'tr', sourceTerm: 'sidebar', translation: 'kenar çubuğu', partOfSpeech: 'noun' },
  { locale: 'tr', sourceTerm: 'author', translation: 'yazar', partOfSpeech: 'noun' },
  { locale: 'tr', sourceTerm: 'author', translation: 'geliştirici', partOfSpeech: 'noun' },
  { locale: 'tr', sourceTerm: 'book', translation: 'kitap', partOfSpeech: 'noun' },
]

function entry(msgid: string, msgstr: string | string[], extra: Partial<AuditEntry> = {}): AuditEntry {
  return {
    key: msgid,
    msgid,
    msgstr: Array.isArray(msgstr) ? msgstr : [msgstr],
    comments: [],
    references: [],
    fuzzy: false,
    ...extra,
  }
}

function check(e: AuditEntry, all: AuditEntry[] = [e]) {
  const ctx = buildRuleContext({ locale: 'tr', glossary: GLOSSARY, nplurals: 2, entries: all })
  return runRules(e, ctx)
}

const rules = (e: AuditEntry, all?: AuditEntry[]) => check(e, all).map((f) => f.rule)
const severityOf = (e: AuditEntry, rule: string) => check(e).find((f) => f.rule === rule)?.severity

describe('rule profiles', () => {
  function forLocale(locale: string, msgid: string, msgstr: string) {
    const e = { key: msgid, msgid, msgstr: [msgstr], comments: [], references: [], fuzzy: false }
    const ctx = buildRuleContext({ locale, glossary: [], nplurals: 2, entries: [e] })
    return runRules(e, ctx).map((f) => f.rule)
  }

  it('runs the Turkish-specific rules for tr', () => {
    expect(profileFor('tr').rules.has('title-case')).toBe(true)
    expect(profileFor('tr').rules.has('apostrophe')).toBe(true)
  })

  // German capitalizes every noun by rule, so title-case would flag correct
  // translations wholesale. A locale with no profile gets the universal subset.
  it('leaves title-case and apostrophe out for a locale with no profile', () => {
    expect(profileFor('de').rules.has('title-case')).toBe(false)
    expect(profileFor('de').rules.has('apostrophe')).toBe(false)
  })

  it('does not flag German noun capitalization', () => {
    expect(forLocale('de', 'Save All Changes', 'Alle Änderungen Speichern')).not.toContain('title-case')
  })

  it('still runs the language-agnostic rules for a locale with no profile', () => {
    expect(forLocale('de', '%s comments', 'Kommentare')).toContain('placeholder')
    expect(forLocale('de', 'Read <a>more</a>', 'Mehr lesen')).toContain('html')
  })

  // Rules files are per locale, so a regional locale no longer inherits what
  // a pack once gave every locale of its language.
  it('leaves title-case out for a regional locale with no rules file', () => {
    expect(profileFor('pt-br').rules.has('title-case')).toBe(false)
  })

  it('carries a glossary stem tolerance the profile can tune', () => {
    expect(profileFor('tr').glossaryStemRatio).toBeGreaterThan(0)
    expect(profileFor('de').glossaryStemRatio).toBeGreaterThan(0)
  })
})

describe('placeholder rule', () => {
  it('flags a dropped placeholder as an error', () => {
    expect(rules(entry('%s comments', 'yorumlar'))).toContain('placeholder')
    expect(severityOf(entry('%s comments', 'yorumlar'), 'placeholder')).toBe('error')
  })

  it('flags an added placeholder the source never had', () => {
    expect(rules(entry('Comments', '%s yorum'))).toContain('placeholder')
  })

  it('accepts placeholders that survive, including positional ones', () => {
    expect(rules(entry('%1$s of %2$s', '%2$s içinde %1$s'))).not.toContain('placeholder')
  })

  it('accepts unnumbered placeholders that the translation numbers to move them', () => {
    expect(rules(entry('%s by %s', '%2$s tarafından %1$s'))).not.toContain('placeholder')
    expect(rules(entry('%s %s', '%2$s'))).toContain('placeholder')
  })

  it('tells a translation that moved unnumbered placeholders to number them', () => {
    const finding = check(entry('%s of %d', '%d içinden %s')).find((f) => f.rule === 'placeholder')
    expect(finding?.severity).toBe('error')
    expect(finding?.message).toBe('translation moves %s, %d out of the order the code fills them in; number them (%1$s, %2$d) to move them')
  })
})

// A plural form answers to the numbers the catalogue's formula sends it, not to
// its position: msgstr[0] is "one" in English and German, but also 21 and 31 in
// Russian, and every number in Japanese. The headers are translate.wordpress.org's.
// sprintf reads what follows a single percent sign as the next placeholder.
// PHP 8 stops the page there, and the review approved it (#125).
describe('placeholder rule and a lost %%', () => {
  const said = (e: AuditEntry) => check(e).filter((f) => f.rule === 'placeholder').map((f) => `${f.severity}: ${f.message}`)
  const BROKEN = 'error: translation has a single % where the code fills in placeholders; write %% for a percent sign'

  it('reports it, and takes the sign in its other place', () => {
    expect(said(entry('%d%% off', '%d% indirim'))).toEqual([BROKEN])
    expect(said(entry('%d%% off', '%%%d indirim'))).toEqual([])
  })

  it('leaves a sign alone where nothing is filled in', () => {
    expect(said(entry('100% off', '%100 indirim'))).toEqual([])
  })

  it('takes a suffix after the sign', () => {
    expect(said(entry('100% off', '100%-os kedvezmény'))).toEqual([])
    expect(said(entry('50% off', '50%-owa zniżka'))).toEqual([])
  })

  it('still reports a placeholder that was lost after a number', () => {
    expect(said(entry('Level 2%s', 'Seviye 2'))).toEqual(['error: translation is missing placeholder(s) %s'])
  })

  it('looks at each plural form', () => {
    expect(said(entry('%d%% off', ['%%%d indirim', '%d% indirim'], { msgidPlural: '%d%% off' }))).toEqual([BROKEN.replace('error: ', 'error: msgstr[1]: ')])
  })
})

describe('placeholder rule on plural forms', () => {
  const ARABIC =
    'nplurals=6; plural=(n == 0) ? 0 : ((n == 1) ? 1 : ((n == 2) ? 2 : ((n % 100 >= 3 && n % 100 <= 10) ? 3 : ((n % 100 >= 11 && n % 100 <= 99) ? 4 : 5))));'
  const RUSSIAN =
    'nplurals=3; plural=(n % 10 == 1 && n % 100 != 11) ? 0 : ((n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 1 : 2);'
  const HEBREW = 'nplurals=2; plural=n != 1;'
  const JAPANESE = 'nplurals=1; plural=0;'

  // Each placeholder finding as "severity: message", so a test says which of
  // the two it expects.
  function placeholderFindings(locale: string, header: string, nplurals: number, e: AuditEntry) {
    const distribution = pluralDistribution(header, nplurals)
    const ctx = buildRuleContext({
      locale,
      glossary: [],
      nplurals,
      entries: [e],
      ...(distribution === undefined ? {} : { pluralDistribution: distribution }),
    })
    return runRules(e, ctx)
      .filter((f) => f.rule === 'placeholder')
      .map((f) => `${f.severity}: ${f.message}`)
  }
  const TURKISH = 'nplurals=2; plural=n > 1;'

  // Turkish and French send 0 to the form for one as well. Core guards zero
  // with its own string ("No comments"), translate.wordpress.org compares that
  // form with the singular, and so does msgfmt, which is lenient on a form it
  // sees fewer than five times. An error here rejects a correct translation
  // without the model ever seeing it.
  // %1$s is the %s of an all-unnumbered source, so this form keeps the name
  // and says its one number in words.
  it('reads a numbered placeholder in a form for one as the source\'s unnumbered one', () => {
    const forms = ['لا عناصر لدى %s', 'لدى %1$s عنصر واحد', 'لدى %s عنصران', 'لدى %s %d عناصر', 'لدى %s %d عنصرًا', 'لدى %s %d عنصر']
    const findings = placeholderFindings('ar', ARABIC, 6, entry('%s has %d item', forms, { msgidPlural: '%s has %d items' }))
    expect(findings.filter((f) => f.startsWith('error'))).toEqual([])
  })

  it('lets the form for one in an n > 1 locale follow the singular', () => {
    expect(
      placeholderFindings('tr', TURKISH, 2, entry('One comment', ['Bir yorum', '%s yorum'], { msgidPlural: '%s comments' })),
    ).toEqual([])
    // translate.wordpress.org compares it with a singular that has %s, so it
    // warns, and the model weighs that.
    expect(
      placeholderFindings('fr', TURKISH, 2, entry('%s comment', ['Un commentaire', '%s commentaires'], { msgidPlural: '%s comments' })),
    ).toEqual([glotpress('%s', 0)])
  })

  const glotpress = (placeholders: string, form: number) =>
    `suspect: translate.wordpress.org warns about placeholder(s) ${placeholders} in msgstr[${form}], though the form is right for the numbers its plural formula serves`

  // WordPress core's approved Arabic: the forms for zero, one and two say the
  // number in words. That is no error, but translate.wordpress.org warns on it,
  // so it is left to the model as a suspect rather than called clean.
  it('lets a form for a single number spell the number out', () => {
    const e = entry(
      '%d result found.',
      [
        'لم يتم العثور على نتائج.',
        'تم العثور على نتيجة واحدة.',
        'تم العثور على نتيجتين.',
        'تم العثور على %d نتائج.',
        'تم العثور على %d نتيجة.',
        'تم العثور على %d نتيجة.',
      ],
      { msgidPlural: '%d results found.' },
    )
    expect(placeholderFindings('ar', ARABIC, 6, e)).toEqual([glotpress('%d', 0)])
  })

  it('still requires the number in a form that serves many numbers', () => {
    const e = entry(
      '%d item',
      ['لا عناصر', 'عنصر واحد', 'عنصران', 'عناصر', '%d عنصرًا', '%d عنصر'],
      { msgidPlural: '%d items' },
    )
    expect(placeholderFindings('ar', ARABIC, 6, e)).toEqual([
      'error: msgstr[3]: translation is missing placeholder(s) %d',
    ])
  })

  it('still refuses a placeholder the source does not have, even in a form for one number', () => {
    const e = entry(
      '%d item',
      ['لا عناصر', 'عنصر %s واحد', 'عنصران', '%d عناصر', '%d عنصرًا', '%d عنصر'],
      { msgidPlural: '%d items' },
    )
    expect(placeholderFindings('ar', ARABIC, 6, e)).toEqual([
      'error: msgstr[1]: translation adds placeholder(s) %s the source does not have',
    ])
  })

  // Saying the number in words loses one argument, the number. A form for one
  // number that also lost the name has lost something no formula excuses.
  it('still requires the other placeholders in a form for one number', () => {
    const forms = (one: string) => ['لا عناصر لدى %s', one, 'لدى %s عنصران', 'لدى %s %d عناصر', 'لدى %s %d عنصرًا', 'لدى %s %d عنصر']
    const plural = { msgidPlural: '%s has %d items' }
    expect(placeholderFindings('ar', ARABIC, 6, entry('%s has %d item', forms('لديه عنصر واحد'), plural))).toEqual([
      'error: msgstr[1]: translation is missing placeholder(s) %s, %d',
    ])
    // The form's only placeholder takes the first argument, the name, so the
    // count is lost as well as the %s.
    expect(placeholderFindings('ar', ARABIC, 6, entry('%s has %d item', forms('لدى %d عنصر'), plural))).toEqual([
      'error: msgstr[1]: translation is missing placeholder(s) %s, %d',
    ])
    expect(placeholderFindings('ar', ARABIC, 6, entry('%s has %d item', forms('لدى %s عنصر واحد'), plural))).toEqual([glotpress('%d', 0)])
  })

  it('lets the form for one drop the count and keep the rest', () => {
    const e = entry('%1$s response to %2$s', ['תגובה אחת על %2$s', '%1$s תגובות על %2$s'], {
      msgidPlural: '%1$s responses to %2$s',
    })
    expect(placeholderFindings('he', HEBREW, 2, e)).toEqual([glotpress('%1$s', 0)])
  })

  // A placeholder written twice is two arguments: losing both is losing two.
  it('counts each occurrence a form for one number loses', () => {
    const e = entry('%d item and %d selected', ['Ausgewählt', '%d Elemente, %d ausgewählt'], {
      msgidPlural: '%d items and %d selected',
    })
    expect(placeholderFindings('de', 'nplurals=2; plural=n != 1;', 2, e)).toEqual([
      'error: msgstr[0]: translation is missing placeholder(s) %d',
    ])
  })

  it('lets a form for one drop one copy of a positioned number written twice', () => {
    const e = entry('%1$s: %2$d item (%2$d new)', ['%1$s: ein Element (%2$d neu)', '%1$s: %2$d Elemente (%2$d neu)'], {
      msgidPlural: '%1$s: %2$d items (%2$d new)',
    })
    expect(placeholderFindings('de', 'nplurals=2; plural=n != 1;', 2, e)).toEqual([glotpress('%2$d', 0)])
  })

  it('takes any numeric conversion as the number, not only %d', () => {
    const e = entry('%1$s ran %2$.1f mile', ['Gelaufen: %2$.1f Meile', '%1$s lief %2$.1f Meilen'], {
      msgidPlural: '%1$s ran %2$.1f miles',
    })
    expect(placeholderFindings('de', 'nplurals=2; plural=n != 1;', 2, e)).toEqual([
      'error: msgstr[0]: translation is missing placeholder(s) %1$s',
    ])
  })

  // Placeholders without a position take the arguments in order, so a form
  // that drops the first leaves the next one printing the number.
  it('does not let a form for one drop a placeholder the next one would shift into', () => {
    const e = entry(
      '%d item in %s',
      ['لا عناصر في %s', 'عنصر واحد في %s', 'عنصران في %s', '%d عناصر في %s', '%d عنصرًا في %s', '%d عنصر في %s'],
      { msgidPlural: '%d items in %s' },
    )
    // The %s left standing takes the count, so the title is lost too.
    expect(placeholderFindings('ar', ARABIC, 6, e)).toEqual([
      'error: msgstr[0], msgstr[1], msgstr[2]: translation is missing placeholder(s) %d, %s',
    ])
  })

  // Two unnumbered placeholders written the same way look alike: a bare copy
  // left in the form does not say which one it is, and it prints argument 1.
  it('does not let a form for one drop one of two identical unnumbered placeholders', () => {
    const plural = { msgidPlural: '%d items and %d selected' }
    const drop = (one: string) =>
      placeholderFindings('de', 'nplurals=2; plural=n != 1;', 2, entry('%d item and %d selected', [one, '%d Elemente, %d ausgewählt'], plural))
    expect(drop('Ein Element, %d ausgewählt')).toEqual(['error: msgstr[0]: translation is missing placeholder(s) %d'])
    // A form that numbers the one it kept says which argument it means.
    expect(drop('Ein Element, %2$d ausgewählt')).toEqual([glotpress('%d', 0)])
    expect(drop('%1$d Element, eins ausgewählt')).toEqual([glotpress('%d', 0)])
    const e = entry('%s item in %s', ['لا عناصر في %s', 'عنصر واحد في %s', 'عنصران في %s', '%s عناصر في %s', '%s عنصرًا في %s', '%s عنصر في %s'], {
      msgidPlural: '%s items in %s',
    })
    expect(placeholderFindings('ar', ARABIC, 6, e)).toEqual(['error: msgstr[0], msgstr[1], msgstr[2]: translation is missing placeholder(s) %s'])
    // Beside %1$d, the source's one bare %d is the same argument, so the form's %d is not ambiguous.
    const total = entry('%d item (%1$d total)', ['Ein Element (%d insgesamt)', '%d Elemente (%1$d insgesamt)'], {
      msgidPlural: '%d items (%1$d total)',
    })
    expect(placeholderFindings('de', 'nplurals=2; plural=n != 1;', 2, total)).toEqual([glotpress('%d', 0)])
    // Both copies of a brace placeholder print the same value.
    const brace = entry('{count} item ({count} new)', ['Ein Element ({count} neu)', '{count} Elemente ({count} neu)'], {
      msgidPlural: '{count} items ({count} new)',
    })
    expect(placeholderFindings('de', 'nplurals=2; plural=n != 1;', 2, brace)).toEqual([glotpress('{count}', 0)])
  })

  it('does not let the form for one drop the title with the count', () => {
    const e = entry('%1$s response to %2$s', ['תגובה אחת', '%1$s תגובות על %2$s'], {
      msgidPlural: '%1$s responses to %2$s',
    })
    expect(placeholderFindings('he', HEBREW, 2, e)).toEqual([
      'error: msgstr[0]: translation is missing placeholder(s) %1$s, %2$s',
    ])
  })

  // The GNU gettext manual's example source, in Russian: msgstr[0] also serves
  // 21 and 31, so it needs the number even though the English singular has none.
  it('reads a Russian first form as serving 21 and 31 too', () => {
    const plural = { msgidPlural: '%d files removed' }
    const right = entry('One file removed', ['%d файл удалён', '%d файла удалено', '%d файлов удалено'], plural)
    const wrong = entry('One file removed', ['Один файл удалён', '%d файла удалено', '%d файлов удалено'], plural)
    expect(placeholderFindings('ru', RUSSIAN, 3, right)).toEqual([glotpress('%d', 0)])
    expect(placeholderFindings('ru', RUSSIAN, 3, wrong)).toEqual([
      'error: msgstr[0]: translation is missing placeholder(s) %d',
    ])
  })

  // Yoast SEO's Russian translation, shortened: msgstr[0] dropped the number
  // of instances, which 21 or 31 of them would print.
  it('finds a placeholder a Russian first form dropped from the plural', () => {
    const e = entry(
      'The text contains %3$d consecutive sentences starting with the same word.',
      [
        'Ваш текст содержит %3$d предложений подряд, которые начинаются с одного и того же слова.',
        'Ваш текст содержит %4$d частей, где %3$d предложений подряд начинаются с одного и того же слова.',
        'Ваш текст содержит %4$d частей, где %3$d предложений подряд начинаются с одного и того же слова.',
      ],
      { msgidPlural: 'The text contains %4$d instances where %3$d or more consecutive sentences start with the same word.' },
    )
    expect(placeholderFindings('ru', RUSSIAN, 3, e)).toEqual([
      'error: msgstr[0]: translation is missing placeholder(s) %4$d',
    ])
  })

  it('reads the one Japanese form against the plural', () => {
    const plural = { msgidPlural: '%d files removed' }
    expect(placeholderFindings('ja', JAPANESE, 1, entry('One file removed', ['%d 個のファイルを削除しました'], plural))).toEqual([])
    expect(
      placeholderFindings('ja', JAPANESE, 1, entry('One file removed', ['1 個のファイルを削除しました'], plural)),
    ).toEqual(['error: translation is missing placeholder(s) %d'])
  })

  it('accepts a placeholder the singular has and the plural does not', () => {
    const e = entry('%s: one file', ['%s: eine Datei', '%d Dateien'], { msgidPlural: '%d files' })
    expect(placeholderFindings('de', 'nplurals=2; plural=n != 1;', 2, e)).toEqual([])
  })

  // Without a formula to read, nothing says which numbers a form serves, so the
  // rule keeps reading msgstr[0] as the singular.
  it('keeps reading the first form as the singular without a formula', () => {
    const e = entry('%d item', ['عنصر واحد', '%d عناصر'], { msgidPlural: '%d items' })
    expect(placeholderFindings('ar', 'nplurals=2;', 2, e)).toEqual([
      'error: msgstr[0]: translation is missing placeholder(s) %d',
    ])
  })
})

// Only the first problem was reported, so a repair of msgstr[0] left the one in
// msgstr[2] for the next review to find (#141).
describe('placeholder rule on several plural forms', () => {
  const RUSSIAN =
    'nplurals=3; plural=(n % 10 == 1 && n % 100 != 11) ? 0 : ((n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 1 : 2);'
  const said = (e: AuditEntry) => {
    const pluralDistributionOf = pluralDistribution(RUSSIAN, 3)!
    const ctx = buildRuleContext({ locale: 'ru', glossary: [], nplurals: 3, entries: [e], pluralDistribution: pluralDistributionOf })
    return runRules(e, ctx).filter((f) => f.rule === 'placeholder').map((f) => f.message)
  }
  const files = (...forms: string[]) => entry('%d file', forms, { msgidPlural: '%d files' })

  it('reports each problem, with the form it is in', () => {
    expect(said(files('файл', '%d файла', '%d файлов %s'))).toEqual([
      'msgstr[0]: translation is missing placeholder(s) %d',
      'msgstr[2]: translation adds placeholder(s) %s the source does not have',
    ])
  })

  it('names the forms with the same problem in one finding', () => {
    expect(said(files('файл', '%d файла', 'файлов'))).toEqual(['msgstr[0], msgstr[2]: translation is missing placeholder(s) %d'])
  })

  it('counts a form by its place, not by the filled ones before it', () => {
    const e = entry('%d file', ['', 'dosyalar'], { msgidPlural: '%d files' })
    expect(check(e).filter((f) => f.rule === 'placeholder').map((f) => f.message)).toEqual([
      'msgstr[1]: translation is missing placeholder(s) %d',
    ])
  })

  it('reports a lost %% beside placeholders that moved', () => {
    expect(check(entry('%d%% of %s', '%s %d%')).filter((f) => f.rule === 'placeholder').map((f) => f.message)).toEqual([
      expect.stringMatching(/^translation has a single % /),
      expect.stringMatching(/^translation moves /),
    ])
  })

  it.each([
    ['%d items in %s', '%s içinde %s öğe', '%d'],
    ['{a} and {b}', '{a} ve {a}', '{b}'],
  ])('does not say that %j has no such placeholder when one was written twice for another', (source, text, lost) => {
    expect(check(entry(source, text)).filter((f) => f.rule === 'placeholder').map((f) => f.message)).toEqual([
      `translation is missing placeholder(s) ${lost}`,
    ])
  })

  it('reports a lost and an added placeholder of one text', () => {
    expect(check(entry('%s files', '%d dosya')).filter((f) => f.rule === 'placeholder').map((f) => f.message)).toEqual([
      'translation is missing placeholder(s) %s',
      'translation adds placeholder(s) %d the source does not have',
    ])
  })
})

describe('html rule', () => {
  it('flags a dropped tag', () => {
    expect(rules(entry('Read <a href="%s">more</a>', 'Daha fazlasını oku'))).toContain('html')
  })

  it('accepts tags that survive in a different order', () => {
    expect(rules(entry('<strong>Save</strong> now', 'Şimdi <strong>kaydet</strong>'))).not.toContain('html')
  })
})

describe('plural-count rule', () => {
  it('flags a plural entry missing a form', () => {
    const e = entry('%s comment', ['%s yorum'], { msgidPlural: '%s comments' })
    expect(rules(e)).toContain('plural-count')
    expect(severityOf(e, 'plural-count')).toBe('error')
  })

  it('accepts a plural entry with both forms', () => {
    const e = entry('%s comment', ['%s yorum', '%s yorum'], { msgidPlural: '%s comments' })
    expect(rules(e)).not.toContain('plural-count')
  })
})

describe('whitespace rule', () => {
  it('flags a lost trailing space', () => {
    expect(rules(entry('Posted by ', 'Yazan'))).toContain('whitespace')
  })

  it('accepts matching whitespace', () => {
    expect(rules(entry('Posted by ', 'Yazan '))).not.toContain('whitespace')
  })
})

describe('untranslated rule', () => {
  it('flags a translation identical to the source as a suspect', () => {
    expect(rules(entry('Settings', 'Settings'))).toContain('untranslated')
    expect(severityOf(entry('Settings', 'Settings'), 'untranslated')).toBe('suspect')
  })

  it('ignores an empty translation, which is simply unsubmitted', () => {
    expect(rules(entry('Settings', ''))).not.toContain('untranslated')
  })

  // Some sites have a page per language, so an address kept as it is needs a
  // look, and "identical to the source" does not say what to look for.
  it('says what to check when the string is only a web address', () => {
    for (const url of ['https://wordpress.org/', 'https://wordpress.org/plugins/%s/', 'https://example.com/cookies/#enable']) {
      const found = check(entry(url, url)).filter((f) => f.rule === 'untranslated')
      expect(found).toEqual([
        { rule: 'untranslated', severity: 'suspect', message: 'same address as the source; check if the site has a page in your language' },
      ])
    }
  })

  it('does not say that of a sentence that has a web address in it', () => {
    const text = 'Read more at https://wordpress.org/'
    const found = check(entry(text, text)).filter((f) => f.rule === 'untranslated')
    expect(found.map((f) => f.message)).toEqual(['translation is identical to the source'])
  })
})

describe('punctuation rule', () => {
  it('flags a lost trailing colon', () => {
    expect(rules(entry('Name:', 'Ad'))).toContain('punctuation')
  })

  it('accepts a preserved ellipsis', () => {
    expect(rules(entry('Loading…', 'Yükleniyor…'))).not.toContain('punctuation')
  })
})

describe('title-case rule', () => {
  it('flags a translation mirroring English title case', () => {
    expect(rules(entry('Save All Changes', 'Tüm Değişiklikleri Kaydet'))).toContain('title-case')
  })

  it('flags a translation that title-cases a sentence-case source', () => {
    expect(rules(entry('Save changes', 'Değişiklikleri Kaydet'))).toContain('title-case')
  })

  it('accepts normal Turkish sentence case', () => {
    expect(rules(entry('Save All Changes', 'Tüm değişiklikleri kaydet'))).not.toContain('title-case')
  })

  it('does not count allowlisted brands as title case', () => {
    expect(rules(entry('WordPress Themes', 'WordPress temaları'))).not.toContain('title-case')
  })

  it('does not count acronyms', () => {
    expect(rules(entry('Export CSV', 'CSV dışa aktar'))).not.toContain('title-case')
  })

  it('treats a mid-sentence capital in a sentence-case source as a proper noun', () => {
    expect(rules(entry('Connect your Google Analytics account', 'Google Analytics hesabınızı bağlayın'))).not.toContain(
      'title-case',
    )
  })

  it('does not flag a single-word translation', () => {
    expect(rules(entry('Settings', 'Ayarlar'))).not.toContain('title-case')
  })
})

describe('title-case rule, Turkish capitalization categories', () => {
  it('does not flag a word starting a new sentence', () => {
    expect(rules(entry('It failed. Contact support.', 'Bir şey oldu. Ayrıntılar için destek ile görüşün.'))).not.toContain(
      'title-case',
    )
  })

  it('does not flag a word after a colon or question mark', () => {
    expect(rules(entry('Note: check your settings', 'Not: Ayarlarınızı kontrol edin'))).not.toContain('title-case')
    expect(rules(entry('Ready? Start now', 'Hazır mısınız? Şimdi başlayın'))).not.toContain('title-case')
  })

  it('does not flag an acronym carrying a Turkish suffix', () => {
    expect(rules(entry('Download the PDF now', "Şimdi PDF'yi indir"))).not.toContain('title-case')
    expect(rules(entry('Copy the URL', "Bağlantı URL'sini kopyala"))).not.toContain('title-case')
  })

  it('does not flag language and nationality names, which Turkish capitalizes', () => {
    expect(rules(entry('Set the language to English', 'Uygulama dilini İngilizce yap'))).not.toContain('title-case')
    expect(rules(entry('Turkish users', 'Türk kullanıcılar'))).not.toContain('title-case')
  })

  it('does not flag a day or month name in a specific date', () => {
    expect(rules(entry('Expires on 12 May', '12 Mayıs tarihinde sona erer'))).not.toContain('title-case')
    expect(rules(entry('Conquest of Istanbul', '29 Mayıs 1453 Salı günü fetih'))).not.toContain('title-case')
    expect(rules(entry('Starts on 25 June', 'Festival 25 Haziran\'da başlayacak'))).not.toContain('title-case')
  })

  // TDK madde Ç capitalizes a day or month name only in a specific date and keeps
  // it lowercase in generic use, so a capital without a date is a real error.
  it('flags a capitalized day or month name outside a specific date', () => {
    expect(rules(entry('Every Monday', 'Her Pazartesi'))).toContain('title-case')
    expect(rules(entry('We meet on Thursdays', 'Toplantıları Perşembe günleri yaparız'))).toContain('title-case')
    expect(rules(entry('Schools open in September', 'Okullar Eylülde açılır'))).toContain('title-case')
  })

  it('treats a placeholder next to a month name as the date number', () => {
    expect(rules(entry('Expires on %s May', '%s Mayıs tarihinde sona erer'))).not.toContain('title-case')
    expect(rules(entry('Expires %1$s %2$s', 'Mayıs %1$s tarihinde'))).not.toContain('title-case')
  })

  // A placeholder used to vanish before tokenizing, which made the word after it
  // look sentence-initial and hid a real mid-string capital.
  it('does not let a leading placeholder hide a capitalized word', () => {
    expect(rules(entry('Save %s', '%s Kaydet'))).toContain('title-case')
    expect(rules(entry('%s comments', '%s Yorum'))).toContain('title-case')
  })

  it('keeps language and nation names exempt regardless of any date context', () => {
    expect(rules(entry('Turkish users', 'Her gün Türk kullanıcılar'))).not.toContain('title-case')
  })

  it('still flags a genuine calque of English title case', () => {
    expect(rules(entry('Save All Changes', 'Tüm Değişiklikleri Kaydet'))).toContain('title-case')
  })

  it('still flags a capitalized ordinary word mid-sentence', () => {
    expect(rules(entry('Save changes', 'Değişiklikleri Kaydet'))).toContain('title-case')
  })
})

describe('title-case rule, user-supplied proper nouns', () => {
  function withNouns(msgid: string, msgstr: string, properNouns: string[]) {
    const e = entry(msgid, msgstr)
    const ctx = buildRuleContext({ locale: 'tr', glossary: GLOSSARY, nplurals: 2, entries: [e], properNouns })
    return runRules(e, ctx).map((f) => f.rule)
  }

  it('exempts a single-word name the user supplied', () => {
    expect(withNouns('Server in Izmir', 'Sunucu İzmir konumunda', ['İzmir'])).not.toContain('title-case')
  })

  // TDK capitalizes every word of an institution name, so a correct one looks
  // exactly like an English title-case calque unless it is matched as a phrase.
  it('exempts every word of a multi-word institution name', () => {
    expect(withNouns('Approved by TDK', 'Türk Dil Kurumu tarafından onaylandı', ['Türk Dil Kurumu'])).not.toContain(
      'title-case',
    )
  })

  it('exempts a phrase whose last word carries a Turkish suffix', () => {
    expect(withNouns('TDK decision', 'Türk Dil Kurumu\'nun kararı', ['Türk Dil Kurumu'])).not.toContain('title-case')
  })

  it('does not exempt a phrase word used on its own', () => {
    expect(withNouns('Language settings', 'Dil Ayarları', ['Türk Dil Kurumu'])).toContain('title-case')
  })

  it('matches the phrase case-insensitively in Turkish', () => {
    expect(withNouns('Historic event', 'Bu Kurtuluş Savaşı dönemidir', ['kurtuluş savaşı'])).not.toContain('title-case')
  })

  it('still flags an ordinary calque when a name list is present', () => {
    expect(withNouns('Save All Changes', 'Tüm Değişiklikleri Kaydet', ['İzmir'])).toContain('title-case')
  })
})

describe('glossary rule', () => {
  it('flags a translation ignoring the approved term', () => {
    const e = entry('Sidebar', 'Yan menü')
    expect(rules(e)).toContain('glossary')
    expect(severityOf(e, 'glossary')).toBe('suspect')
  })

  it('accepts the approved term carrying a Turkish suffix', () => {
    expect(rules(entry('Open the sidebar', 'Kenar çubuğunu aç'))).not.toContain('glossary')
  })

  it('accepts any of several approved alternatives', () => {
    expect(rules(entry('Author', 'Geliştirici'))).not.toContain('glossary')
    expect(rules(entry('Author', 'Yazar'))).not.toContain('glossary')
  })

  it('only fires when the source actually contains the term', () => {
    expect(rules(entry('Settings', 'Ayarlar'))).not.toContain('glossary')
  })

  it('matches the term on a word boundary, not inside another word', () => {
    expect(rules(entry('Bookmark this', 'Bunu işaretle'))).not.toContain('glossary')
  })
  // The source is English whatever the locale. Lowered by Turkish rules,
  // "Image" became "ımage" and no longer held the term "image", so every term
  // with an i went unchecked wherever the source capitalized it.
  it('finds a term in a capitalized English source under Turkish casing', () => {
    const glossary: GlossaryEntry[] = [
      { locale: 'tr', sourceTerm: 'image', translation: 'görsel', partOfSpeech: 'noun' },
      { locale: 'tr', sourceTerm: 'insert', translation: 'ekle', partOfSpeech: 'verb' },
    ]
    const found = (msgid: string) => {
      const e = entry(msgid, 'Resim')
      return runRules(e, buildRuleContext({ locale: 'tr', glossary, nplurals: 2, entries: [e] })).filter(
        (f) => f.rule === 'glossary',
      )
    }
    expect(found('Image')).toHaveLength(1)
    expect(found('IMAGE')).toHaveLength(1)
    expect(found('Insert row')).toHaveLength(1)
    expect(found('Image')[0]!.message).toContain('"image"')
  })
})

/**
 * A longer glossary row speaks for its whole phrase: de has post type =
 * "Inhaltstyp" beside post = "Beitrag".
 */
describe('glossary terms inside longer ones', () => {
  const glossary: GlossaryEntry[] = [
    { locale: 'de', sourceTerm: 'post', translation: 'Beitrag', partOfSpeech: 'noun' },
    { locale: 'de', sourceTerm: 'post type', translation: 'Inhaltstyp', partOfSpeech: 'noun' },
  ]
  const messages = (msgid: string, msgstr: string) => {
    const e = entry(msgid, msgstr)
    return runRules(e, buildRuleContext({ locale: 'de', glossary, nplurals: 2, entries: [e] }))
      .filter((f) => f.rule === 'glossary')
      .map((f) => f.message)
  }

  it('does not look for a term inside a longer one the translation uses', () => {
    expect(messages('The post type.', 'Der Inhaltstyp.')).toEqual([])
  })

  it('still looks for the term elsewhere in the string', () => {
    expect(messages('The post type of this post.', 'Der Inhaltstyp dieses Artikels.')).toEqual([
      'glossary term not used: "post" -> "beitrag"',
    ])
  })

  it('reports both when the longer one is not used', () => {
    expect(messages('The post type.', 'Der Typ.')[0]).toMatch(/"post" -> .*"post type" -> /)
  })
})

/**
 * The tr glossary has rows for both numbers of some words, and Turkish keeps a
 * noun singular after a number.
 */
describe('glossary rows for a singular and its plural', () => {
  const glossary: GlossaryEntry[] = [
    { locale: 'tr', sourceTerm: 'like', translation: 'beğeni', partOfSpeech: 'noun' },
    { locale: 'tr', sourceTerm: 'Likes', translation: 'beğeniler', partOfSpeech: 'noun' },
    { locale: 'tr', sourceTerm: 'members', translation: 'üyeler', partOfSpeech: 'noun' },
  ]
  const messages = (msgid: string, msgstr: string) => {
    const e = entry(msgid, msgstr)
    return runRules(e, buildRuleContext({ locale: 'tr', glossary, nplurals: 2, entries: [e] }))
      .filter((f) => f.rule === 'glossary')
      .map((f) => f.message)
  }

  it('does not ask for the plural where the source has the singular', () => {
    expect(messages('Add a like', 'Bir beğeni ekle')).toEqual([])
    expect(messages('Add a like', 'Bir oy ekle')).toEqual(['glossary term not used: "like" -> "beğeni"'])
  })

  it('accepts the singular wording for a plural source', () => {
    expect(messages('%d likes', '%d beğeni')).toEqual([])
    expect(messages('%d likes', '%d beğeniler')).toEqual([])
    expect(messages('%d likes', '%d oy')).toHaveLength(1)
  })

  it('still finds a singular through a plural row that stands alone', () => {
    expect(messages('This member', 'Bu kişi')).toEqual(['glossary term not used: "members" -> "üyeler"'])
  })
})

/**
 * A glossary row names one form of a term, and English sources use the
 * others. On a Masteriyo run with "course", "quiz", "attempt", "highlights"
 * and "add-on" in the tr glossary, "All Courses", "Export quizzes",
 * "Deleting Quiz Attempts", "Course Highlight" and "addon" were all passed
 * over, so dozens of strings kept the wording the glossary had replaced.
 */
describe('glossary term forms', () => {
  const terms = (sourceTerm: string, translation: string, msgid: string, msgstr = 'zzz') => {
    const glossary: GlossaryEntry[] = [{ locale: 'tr', sourceTerm, translation, partOfSpeech: 'noun' }]
    const e = entry(msgid, msgstr)
    return runRules(e, buildRuleContext({ locale: 'tr', glossary, nplurals: 2, entries: [e] })).filter(
      (f) => f.rule === 'glossary',
    )
  }

  it('finds a singular term in its plural', () => {
    expect(terms('course', 'kurs', 'All Courses')).toHaveLength(1)
    expect(terms('attempt', 'deneme', 'Deleting Quiz Attempts')).toHaveLength(1)
    expect(terms('quiz', 'test', 'Export quizzes')).toHaveLength(1)
    expect(terms('category', 'kategori', 'All categories')).toHaveLength(1)
    expect(terms('box', 'kutu', 'Check boxes')).toHaveLength(1)
  })

  it('finds a plural term in its singular', () => {
    expect(terms('highlights', 'öne çıkanlar', 'Course Highlight')).toHaveLength(1)
    expect(terms('categories', 'kategoriler', 'Category')).toHaveLength(1)
  })

  it('inflects the last word of a phrase', () => {
    expect(terms('payment method', 'ödeme yöntemi', 'Saved payment methods')).toHaveLength(1)
  })

  it('finds a hyphenated term written closed or open', () => {
    expect(terms('add-on', 'modül', 'Install the addon')).toHaveLength(1)
    expect(terms('add-on', 'modül', 'Install the add on')).toHaveLength(1)
    expect(terms('add-on', 'modül', 'Install the Add-Ons')).toHaveLength(1)
  })

  it('still passes a translation that uses the term', () => {
    expect(terms('course', 'kurs', 'All Courses', 'Tüm kurslar')).toHaveLength(0)
  })

  it('reports the term as the glossary stores it', () => {
    expect(terms('course', 'kurs', 'All Courses')[0]!.message).toBe('glossary term not used: "course" -> "kurs"')
  })

  // Stripping "es" from every plural would turn "themes" into "them".
  it('does not make a plural term into another word', () => {
    expect(termForms('themes')).toContain('theme')
    expect(termForms('themes')).not.toContain('them')
    expect(terms('themes', 'temalar', 'Show them all')).toHaveLength(0)
  })

  it('does not find a term inside a longer word', () => {
    expect(terms('course', 'kurs', 'Of coursework')).toHaveLength(0)
    expect(terms('add-on', 'modül', 'Addons-manager')).toHaveLength(1)
  })
})

// A verb's -ed and -ing forms give its row to the model and nothing to the
// rule: the translation changes its form with the source, so "Post deleted"
// rightly holds another word than the row for "delete".
describe('glossary verbs in -ed and -ing', () => {
  const row = (sourceTerm: string, translation: string, partOfSpeech?: string): GlossaryEntry => ({
    locale: 'de',
    sourceTerm,
    translation,
    ...(partOfSpeech === undefined ? {} : { partOfSpeech }),
  })
  const context = (glossary: GlossaryEntry[]) => buildRuleContext({ locale: 'de', glossary, nplurals: 2, entries: [] })
  const terms = (glossary: GlossaryEntry[], msgid: string, plural?: string) => glossaryMatches(msgid, context(glossary), plural).map((m) => m.term)
  const findings = (glossary: GlossaryEntry[], msgid: string, msgstr: string) =>
    runRules(entry(msgid, msgstr), context(glossary)).filter((f) => f.rule === 'glossary')

  it.each([
    ['delete', ['deleted', 'deleting']],
    ['install', ['installed', 'installing']],
    ['apply', ['applied', 'applying']],
    ['display', ['displayed', 'displaying']],
    ['crop', ['cropped', 'cropping']],
    ['cancel', ['canceled', 'cancelled', 'canceling', 'cancelling']],
    ['agree', ['agreed', 'agreeing']],
    ['quit', ['quitting']],
    ['log in', ['logged in', 'logging in']],
    ['bulk edit', ['bulk edited', 'bulk editing']],
    ['sign-in', ['signed-in', 'signed in', 'signing in']],
  ])('spells %s', (term, forms) => {
    expect(verbForms(term)).toEqual(expect.arrayContaining(forms))
  })

  it('doubles the consonant of a short verb, which is another word without it', () => {
    expect(verbForms('strip')).toEqual(['stripped', 'stripping'])
    expect(verbForms('scrap')).not.toContain('scraped')
  })

  it('finds a verb inside a longer term that the source has', () => {
    const glossary = [row('delete', 'löschen', 'verb'), row('deleted post', 'gelöschter Beitrag', 'noun')]
    expect(terms(glossary, 'Restore the deleted post')).toEqual(['deleted post', 'delete'])
    expect(findings(glossary, 'Restore the deleted post', 'Den gelöschten Beitrag holen')).toEqual(
      findings(glossary.slice(1), 'Restore the deleted post', 'Den gelöschten Beitrag holen'),
    )
  })

  it('gives the model the row of a verb, and reports nothing', () => {
    const glossary = [row('delete', 'löschen', 'verb')]
    expect(terms(glossary, 'Post deleted.')).toEqual(['delete'])
    expect(terms(glossary, 'Deleting %s')).toEqual(['delete'])
    expect(findings(glossary, 'Post deleted.', 'Beitrag entfernt.')).toEqual([])
  })

  it('goes on reporting the verb itself, also beside another form of it', () => {
    const glossary = [row('delete', 'löschen', 'verb')]
    expect(findings(glossary, 'Delete the post', 'Beitrag entfernen')).toHaveLength(1)
    expect(findings(glossary, 'Delete what others deleted', 'Entfernen')).toHaveLength(1)
  })

  it('leaves nouns, adjectives and rows with no part of speech alone', () => {
    expect(terms([row('store', 'Shop', 'noun')], 'Data is stored')).toEqual([])
    expect(terms([row('store', 'Shop')], 'Data is stored')).toEqual([])
  })

  it('reads the part of speech however the cell is typed', () => {
    expect(terms([row('delete', 'löschen', ' Verb ')], 'Post deleted.')).toEqual(['delete'])
  })

  it('gives the row of the verb alone when the term is a noun too', () => {
    const glossary = [row('comment', 'Kommentar', 'noun'), row('comment', 'kommentieren', 'verb')]
    const rows = (msgid: string) => glossaryMatches(msgid, context(glossary)).flatMap((m) => m.rows.map((r) => r.translation))
    expect(rows('Ann commented on it')).toEqual(['kommentieren'])
    expect(rows('Add a comment')).toEqual(['Kommentar', 'kommentieren'])
  })

  it('leaves a form to the row that covers it', () => {
    expect(terms([row('update', 'aktualisieren', 'verb'), row('updated', 'aktualisiert', 'adjective')], 'Updated')).toEqual(['updated'])
    expect(terms([row('set', 'festlegen', 'verb'), row('settings', 'Einstellungen', 'noun')], 'This setting')).toEqual(['settings'])
  })

  it('does not take "the following" for the verb', () => {
    const glossary = [row('follow', 'folgen', 'verb')]
    expect(terms(glossary, 'The following plugins')).toEqual([])
    expect(terms(glossary, 'You followed %s')).toEqual(['follow'])
  })

  it('lists such a term after the others', () => {
    const glossary = [row('delete', 'löschen', 'verb'), row('post', 'Beitrag', 'noun')]
    expect(terms(glossary, 'Deleted the post')).toEqual(['post', 'delete'])
  })

  it('looks in the plural source as well, and not in markup or code', () => {
    const glossary = [row('delete', 'löschen', 'verb')]
    expect(terms(glossary, 'One gone', '%d posts deleted')).toEqual(['delete'])
    expect(terms(glossary, 'See <a href="deleted">this</a> or `deleted`')).toEqual([])
  })
})

// Cells as they stand on wp.org, which hold more than the wording.
describe('glossary cells with more in them than the wording', () => {
  const terms = (locale: string, sourceTerm: string, translation: string, msgid: string, msgstr: string) => {
    const e = entry(msgid, msgstr)
    const ctx = buildRuleContext({ locale, glossary: [{ locale, sourceTerm, translation }], nplurals: 2, entries: [e] })
    return { found: runRules(e, ctx).filter((f) => f.rule === 'glossary').length, rows: glossaryMatches(msgid, ctx).flatMap((g) => g.rows.map((r) => r.translation)) }
  }
  const found = (...of: Parameters<typeof terms>) => terms(...of).found

  it('takes a note in brackets for a note', () => {
    expect(found('uk', 'term', 'група (таксономії)', 'Edit term', 'Редагувати група')).toBe(0)
    expect(found('zh-cn', 'GMT time', '标准时间（GMT）', 'Use GMT time', '使用标准时间')).toBe(0)
    expect(found('uk', 'item', 'елемент, пункт (меню)', 'Menu item', 'Пункт')).toBe(0)
    // Two signs are a word there, though not in an alphabet.
    expect(found('zh-cn', 'menu', '菜单 (导航)', 'Open menu', '打开菜单')).toBe(0)
    expect(found('uk', 'term', 'група (таксономії)', 'Edit term', 'Редагувати термін')).toBe(1)
    expect(found('zh-cn', 'menu', '菜单 (导航)', 'Open menu', '打开选项')).toBe(1)
    // The note is still shown to the model, which can read it.
    expect(terms('uk', 'term', 'група (таксономії)', 'Edit term', 'x').rows).toEqual(['група (таксономії)'])
  })

  it('does not take what a bracket leaves of a word for a wording', () => {
    expect(found('tr', 'they', '(on)lar', 'If they ask', 'Sorular')).toBe(1)
    expect(found('tr', 'item', 'öge(ler)', 'Add item', 'Öge ekle')).toBe(0)
  })

  it('reads ; and | between wordings as it reads a comma', () => {
    for (const cell of ['ilke; politika', 'ilke | politika', 'ilke；politika']) {
      expect([cell, found('tr', 'policy', cell, 'New policy', 'Yeni politika')]).toEqual([cell, 0])
      expect([cell, found('tr', 'policy', cell, 'New policy', 'Yeni kural')]).toEqual([cell, 1])
    }
  })

  it('reads HTML code as the character it stands for, on both sides', () => {
    const cell = ['de', 'Drag &amp; drop', 'Ziehen &amp; Ablegen'] as const
    for (const msgid of ['Drag & drop files', 'Drag &amp; drop files']) {
      expect(found(...cell, msgid, 'Dateien verschieben')).toBe(1)
      expect(found(...cell, msgid, 'Dateien per Ziehen & Ablegen')).toBe(0)
      expect(found(...cell, msgid, 'Dateien per Ziehen &amp; Ablegen')).toBe(0)
    }
    expect(terms(...cell, 'Drag & drop', 'x').rows).toEqual(['Ziehen & Ablegen'])
    // Code for a tag is text, and stays that.
    expect(found('de', 'strong', 'stark', 'Use &lt;strong&gt; here', 'x')).toBe(1)
  })

  it('looks past characters that nobody can see', () => {
    for (const unseen of ['\u200B', '\u00AD', '\u2060', '\uFEFF']) {
      expect(found('tr', 'folder', `kla${unseen}sör`, 'New folder', 'Yeni klasör')).toBe(0)
      expect(found('tr', `fol${unseen}der`, 'klasör', 'New folder', 'Yeni dizin')).toBe(1)
      expect(terms('tr', 'folder', `kla${unseen}sör`, 'New folder', 'x').rows).toEqual(['klasör'])
    }
    // These join and part letters in Persian and in Indian scripts.
    expect(terms('fa', 'user', 'می\u200Cشود', 'A user', 'x').rows).toEqual(['می\u200Cشود'])
  })
})

describe('glossary terms in markup', () => {
  const terms = (sourceTerm: string, msgid: string) => {
    const glossary: GlossaryEntry[] = [{ locale: 'tr', sourceTerm, translation: 'zzz', partOfSpeech: 'noun' }]
    const e = entry(msgid, 'yyy')
    return runRules(e, buildRuleContext({ locale: 'tr', glossary, nplurals: 2, entries: [e] })).filter(
      (f) => f.rule === 'glossary',
    )
  }

  // On a Masteriyo run "span" was flagged nineteen times from the counts in
  // status labels, and "login" from a <login> tag a translator must not touch.
  it('does not find a term in a tag name or its attributes', () => {
    expect(terms('span', 'Active <span class="count">(%s)</span>')).toEqual([])
    expect(terms('count', 'Active <span class="count">(%s)</span>')).toEqual([])
    expect(terms('login', 'Go to <login>the page</login>')).toEqual([])
  })

  it('still finds a term in the text between tags', () => {
    expect(terms('page', 'Go to <login>the page</login>')).toHaveLength(1)
    expect(terms('active', 'Active <span class="count">(%s)</span>')).toHaveLength(1)
  })

  // On Hindi core 77 strings were asked for a term that was only in an address,
  // such as "plugin" in https://wordpress.org/plugins/%s/.
  it('does not find a term in a web address', () => {
    expect(terms('plugin', 'https://wordpress.org/plugins/%s/')).toEqual([])
    expect(terms('documentation', 'See https://wordpress.org/documentation/ for help.')).toEqual([])
    expect(terms('support', '<a href="%s">https://wordpress.org/support/</a>')).toEqual([])
  })

  it('still finds a term in the text around a web address', () => {
    expect(terms('plugin', 'Find the plugin at https://wordpress.org/plugins/%s/')).toHaveLength(1)
    expect(terms('page', 'See https://wordpress.org/ or this page')).toHaveLength(1)
  })

  // On nine Turkish reviews 26 cleared entries missed a term only in here, such
  // as "name" in {{customer_name}}.
  it('does not find a term in a placeholder or in code', () => {
    expect(terms('name', 'Dear {{customer_name}}, your order is ready.')).toEqual([])
    expect(terms('link', 'Join: {link}')).toEqual([])
    expect(terms('name', 'Hello ###USER_NAME###')).toEqual([])
    expect(terms('gallery', 'Exclude <code>shivweb-image-gallery/js</code> there.')).toEqual([])
    expect(terms('gallery', 'Use <code class="x">[gallery\n ids="1"]</code>.')).toEqual([])
  })

  it('still finds a term in the text around a placeholder or code', () => {
    expect(terms('name', 'The name is {name}.')).toHaveLength(1)
    expect(terms('gallery', '<code>a</code> gallery <code>b</code>')).toHaveLength(1)
  })

  // Core documents its fields this way as often as with <code>: 49 terms in 31
  // of 12,004 approved Hindi strings were found nowhere else (#121).
  it('does not find a term in backticks or in a name with an underscore', () => {
    expect(terms('content', 'Icons must provide either `content` or `file_path`.')).toEqual([])
    expect(terms('path', 'Icons must provide either `content` or `file_path`.')).toEqual([])
    expect(terms('order', 'Limit result set to posts with a specific menu_order value.')).toEqual([])
    expect(terms('image', 'The option _site-image_url is empty.')).toEqual([])
    expect(terms('gallery', 'Use ```[gallery ids]``` here.')).toEqual([])
  })

  it('still finds a term in the text around such a name', () => {
    expect(terms('content', 'The `content` of the content area')).toHaveLength(1)
    expect(terms('value', 'Limit result set to posts with a specific menu_order value.')).toHaveLength(1)
    expect(terms('order', '`a` order `b`')).toHaveLength(1)
  })

  // An old way to write quotes, with a backtick at the start alone.
  it('does not take a lone backtick for the start of code', () => {
    expect(terms('page', "Neither `this' page nor `that' one")).toHaveLength(1)
    expect(terms('page', 'A ` on the page')).toHaveLength(1)
  })

  // One underscore on each side is emphasis, not a name.
  it('still finds a term that is emphasised with underscores', () => {
    expect(terms('gallery', 'Open the _gallery_ now')).toHaveLength(1)
  })

  // Translating these would be the mistake (#124).
  it('does not find a term in a name that stays in English', () => {
    expect(terms('open', 'Enable Open Graph tags')).toEqual([])
    expect(terms('pingback', 'Remove the X-Pingback header')).toEqual([])
    expect(terms('content', 'The Content-Type header is missing.')).toEqual([])
    expect(terms('options', 'Sends X-Frame-Options with each page.')).toEqual([])
    expect(terms('user', 'Block this User-Agent')).toEqual([])
  })

  it('still finds a term in the text around such a name', () => {
    expect(terms('pingback', 'Send a pingback to the X-Pingback address')).toHaveLength(1)
    expect(terms('open', 'Open the Open Graph settings')).toHaveLength(1)
  })

  it('does not take other words with a capital or a hyphen for a name', () => {
    expect(terms('open', 'Open Settings')).toHaveLength(1)
    expect(terms('add', 'Install the Add-On')).toHaveLength(1)
    expect(terms('axis', 'Label of the X-Axis')).toHaveLength(1)
    expect(terms('type', 'Pick a content-type')).toHaveLength(1)
  })

  // The team's own word on the name is followed.
  it('follows a glossary that has the name itself', () => {
    expect(terms('Open Graph', 'Enable Open Graph tags')).toHaveLength(1)
    expect(terms('Open Graph image', 'Pick an Open Graph image')).toHaveLength(1)
    expect(terms('User-Agent', 'Block this User-Agent')).toHaveLength(1)
  })

  it('leaves a comparison sign alone', () => {
    expect(terms('items', 'Show when items < 5 and pages > 2')).toHaveLength(1)
  })
})

/**
 * A glossary row's translation is one string, and translators put several
 * wordings in it because GlotPress does not search strictly: nl stores
 * "waarschuwing/waarschuwingen", tr and es list synonyms with commas, es writes
 * a plural with a suffix ("dependiente/s"). Each part is an approved wording.
 */
describe('glossary alternatives', () => {
  const glossaryFor = (locale: string, sourceTerm: string, translation: string): GlossaryEntry[] => [
    { locale, sourceTerm, translation },
  ]
  const glossaryRule = (locale: string, glossary: GlossaryEntry[], msgid: string, msgstr: string) => {
    const e = entry(msgid, msgstr)
    return runRules(e, buildRuleContext({ locale, glossary, nplurals: 2, entries: [e] })).filter((f) => f.rule === 'glossary')
  }

  it('splits a row on slashes and commas, trimmed, short parts dropped', () => {
    expect(glossaryAlternatives('waarschuwing/waarschuwingen')).toEqual(['waarschuwing', 'waarschuwingen'])
    expect(glossaryAlternatives('ilke, politika')).toEqual(['ilke', 'politika'])
    expect(glossaryAlternatives('recorrido, gira, viaje')).toEqual(['recorrido', 'gira', 'viaje'])
    expect(glossaryAlternatives('dependiente/s')).toEqual(['dependiente'])
    expect(glossaryAlternatives('kenar çubuğu')).toEqual(['kenar çubuğu'])
  })

  it('lists a part stored in both encodings once', () => {
    expect(glossaryAlternatives('ma\u0301s/m\u00E1s')).toEqual(['m\u00E1s'])
  })

  it('keeps the row whole when every part is too short to stand alone', () => {
    expect(glossaryAlternatives('a/b')).toEqual(['a/b'])
  })

  it('accepts either form of an nl slash row', () => {
    const glossary = glossaryFor('nl', 'alert', 'waarschuwing/waarschuwingen')
    expect(glossaryRule('nl', glossary, 'Emergency Alert', 'Noodwaarschuwing')).toEqual([])
    expect(glossaryRule('nl', glossary, 'Alerts', 'Waarschuwingen')).toEqual([])
  })

  it('still flags a translation that uses none of the alternatives, naming the row as stored', () => {
    const glossary = glossaryFor('nl', 'alert', 'waarschuwing/waarschuwingen')
    expect(glossaryRule('nl', glossary, 'Emergency Alert', 'Noodmelding').map((f) => f.message)).toEqual([
      'glossary term not used: "alert" -> "waarschuwing/waarschuwingen"',
    ])
  })

  it('accepts any synonym of a comma list', () => {
    expect(glossaryRule('tr', glossaryFor('tr', 'policy', 'ilke, politika'), 'Privacy policy', 'Gizlilik politikası')).toEqual([])
  })

  it('accepts the plural an es suffix row abbreviates', () => {
    expect(glossaryRule('es', glossaryFor('es', 'dependency', 'dependiente/s'), 'Dependency', 'Dependientes')).toEqual([])
  })

  it('splits a row on the Arabic comma', () => {
    expect(glossaryAlternatives('تنسيق، أسلوب')).toEqual(['تنسيق', 'أسلوب'])
    expect(glossaryRule('ar', glossaryFor('ar', 'style', 'تنسيق، أسلوب'), 'Responsive styles', 'تنسيقات مستجيبة')).toEqual([])
  })

  it('still flags an Arabic comma row none of whose parts is used', () => {
    expect(glossaryRule('ar', glossaryFor('ar', 'style', 'تنسيق، أسلوب'), 'Style', 'نمط').map((f) => f.message)).toEqual([
      'glossary term not used: "style" -> "تنسيق، أسلوب"',
    ])
  })

  it('matches an Arabic term whatever harakat or tatweel either side carries', () => {
    const detailed = glossaryFor('ar', 'detailed', 'مُفصَّل')
    expect(glossaryRule('ar', detailed, 'Detailed content', 'المحتوى المفصل')).toEqual([])
    expect(glossaryRule('ar', detailed, 'Detailed content', 'المحتوى المفصّل')).toEqual([])
    expect(glossaryRule('ar', detailed, 'Detailed content', 'المحتوى المفـــصل')).toEqual([])
    expect(glossaryRule('ar', glossaryFor('ar', 'free', 'مجاني'), 'Free plan', 'الخطة المجّانية')).toEqual([])
  })

  it('still flags an Arabic translation that uses another word, naming the row as stored', () => {
    expect(glossaryRule('ar', glossaryFor('ar', 'block', 'مُكوِّن'), 'Block settings', 'إعدادات الكتلة').map((f) => f.message)).toEqual([
      'glossary term not used: "block" -> "مُكوِّن"',
    ])
  })

  // Devanagari vowel signs and the virama are spelling, not optional pointing.
  it('leaves the combining marks of other scripts alone', () => {
    expect(glossaryRule('hi', glossaryFor('hi', 'block', 'ब्लॉक'), 'Block settings', 'बलक सेटिंग्स')).toHaveLength(1)
  })

  it('treats a row with no separators as before', () => {
    const glossary = glossaryFor('tr', 'sidebar', 'kenar çubuğu')
    expect(glossaryRule('tr', glossary, 'Open the sidebar', 'Kenar çubuğunu aç')).toEqual([])
    expect(glossaryRule('tr', glossary, 'Sidebar', 'Yan menü')).toHaveLength(1)
  })
})

describe('apostrophe rule', () => {
  it('flags a suffix attached to a brand without an apostrophe', () => {
    expect(rules(entry('Update WordPress', 'WordPressi güncelle'))).toContain('apostrophe')
  })

  it('accepts the apostrophe form', () => {
    expect(rules(entry('Update WordPress', "WordPress'i güncelle"))).not.toContain('apostrophe')
  })

  it('accepts a brand with no suffix at all', () => {
    expect(rules(entry('Update WordPress', 'WordPress güncelle'))).not.toContain('apostrophe')
  })

  /**
   * Measured on a real 1,278-entry submission, this rule produced 65 findings
   * and almost none of them were about a proper noun. A single capital
   * mid-sentence anywhere in the file taught the word as a brand, and the rule
   * then matched any translation word merely starting with it: `and` made
   * `anda` an offender, `list` made `Liste` one, `sun` made `sunt` one.
   */
  it('does not take a capital in mid-sentence for a name', () => {
    const all = [
      // One source capitalises it mid-sentence, as UI copy often does.
      entry('Choose a List to import', 'İçe aktarmak için Listeyi seçin'),
      entry('Delete the list', 'Listeyi sil'),
    ]
    expect(rules(all[0]!, all)).not.toContain('apostrophe')
    expect(rules(all[1]!, all)).not.toContain('apostrophe')
  })

  // A suffixed proper noun in the translation should answer to one in the
  // source. Without that, every brand the file ever mentioned was matched
  // against every translation in it.
  it('only considers a brand this entry own source mentions', () => {
    const all = [
      entry('Share on Facebook', 'Facebook üzerinde paylaş'),
      entry('Nothing to do with it', 'Facebookta bir şey yok'),
    ]
    expect(rules(all[0]!, all)).not.toContain('apostrophe')
    // The second names no brand in its source, so the rule has nothing to say.
    expect(rules(all[1]!, all)).not.toContain('apostrophe')
  })

  it('still flags a real brand from this entry own source', () => {
    expect(rules(entry('Download from GitHub', 'GitHubdan indirin'))).toContain('apostrophe')
  })

  // A curated brand is authoritative: a source that happens to write it in
  // lower case somewhere must not disarm the check.
  it('finds a brand although another entry writes it in lower case', () => {
    const all = [
      entry('the wordpress way', 'wordpress yolu'),
      entry('Update WordPress now', 'WordPressi şimdi güncelle'),
    ]
    expect(rules(all[1]!, all)).toContain('apostrophe')
  })

  it('does not take an ordinary word with a capital for a name', () => {
    expect(rules(entry('Open the Program now', 'Programı şimdi aç'))).not.toContain('apostrophe')
    expect(rules(entry('Visit the Portal', 'Portalı ziyaret et'))).not.toContain('apostrophe')
  })

  it('takes a word with a capital inside for a name', () => {
    expect(rules(entry('Convert to bbPress', 'bbPresse dönüştür'))).toContain('apostrophe')
  })

  it('reads a suffix in the letters of another script', () => {
    expect(rules(entry('Update WordPress', 'WordPressом'))).toContain('apostrophe')
  })

  it('accepts a word that is in the source itself', () => {
    expect(rules(entry("Google's crawler (Googlebot)", 'Google tarayıcısı (Googlebot)'))).not.toContain('apostrophe')
  })

  it('accepts a plural with a case after it, which takes no apostrophe', () => {
    expect(rules(entry('From WordPress sites', 'WordPresslerden'))).not.toContain('apostrophe')
  })

  it('wants the name typed as the source types it', () => {
    expect(rules(entry('Update WordPress', 'wordpressi güncelle'))).not.toContain('apostrophe')
    expect(rules(entry('Update Wordpress', 'Wordpressi güncelle'))).toContain('apostrophe')
  })

  it.each([
    ['Get <b>GitHub</b>', 'GitHubı al'],
    ['Get it (GitHub)', 'GitHubdan al'],
    ['Search in WordPress.org', 'WordPressde ara'],
    ['Share on LinkedIn', 'LinkedInde paylaş'],
    ['Go to %sGitHub%s', '%sGitHuba%s git'],
    ['%1$sWordPress%2$s settings', '%1$sWordPressi%2$s ayarla'],
    ['Share on Instagram', 'Instagramda paylaş'],
  ])('finds the name in %s', (msgid, msgstr) => {
    expect(rules(entry(msgid, msgstr))).toContain('apostrophe')
  })

  it('names a word once, although two names match it', () => {
    const found = check(entry('GitHub or GitHubs', 'GitHubsa bak')).filter((f) => f.rule === 'apostrophe')
    expect(found.map((f) => f.message)).toEqual(['proper noun takes a suffix without an apostrophe: GitHubsa'])
  })

  it('names a word once, although the translation repeats it', () => {
    const found = check(entry('Update WordPress', 'WordPressin, WordPressin ve WordPressi')).filter((f) => f.rule === 'apostrophe')
    expect(found.map((f) => f.message)).toEqual(['proper noun takes a suffix without an apostrophe: WordPressin, WordPressi'])
  })

  it('checks each plural form', () => {
    const e = entry('%s GitHub fork', ["%s GitHub'ı", '%s GitHubı'], { msgidPlural: '%s GitHub forks' })
    expect(rules(e)).toContain('apostrophe')
  })
})

describe('inconsistent rule', () => {
  const save = (msgstr: string, msgctxt?: string) => ({
    ...entry('Save', msgstr),
    key: `${msgctxt ?? ''} ${msgstr}`,
    ...(msgctxt === undefined ? {} : { msgctxt }),
  })
  const said = (e: AuditEntry, entries: AuditEntry[]) =>
    check(e, entries).filter((f) => f.rule === 'inconsistent').map((f) => f.message)

  it('flags the same source translated two different ways in one file', () => {
    const a = save('Kaydet')
    const b = save('Sakla', 'ctx')
    expect(rules(a, [a, b])).toContain('inconsistent')
    expect(rules(b, [a, b])).toContain('inconsistent')
  })

  it('accepts consistent repeats', () => {
    const a = save('Kaydet')
    const b = save('Kaydet', 'ctx')
    expect(rules(a, [a, b])).not.toContain('inconsistent')
  })

  // A context is there to say that the source means something else here.
  it('accepts two translations when each has a context of its own', () => {
    const a = save('Kaydet', 'verb')
    const b = save('Kayıt', 'noun')
    expect(rules(a, [a, b])).not.toContain('inconsistent')
    expect(rules(b, [a, b])).not.toContain('inconsistent')
  })

  it('counts only the wordings an entry can be compared with', () => {
    const bare = save('Sakla')
    const verb = save('Kaydet', 'verb')
    const noun = save('Kayıt', 'noun')
    const all = [bare, verb, noun]
    expect(said(bare, all)).toEqual(['the same source is translated 3 different ways in this file'])
    expect(said(verb, all)).toEqual(['the same source is translated 2 different ways in this file'])
  })

  it('takes an empty context for none', () => {
    const a = save('Kaydet', '')
    const b = save('Sakla', 'ctx')
    expect(rules(a, [a, b])).toContain('inconsistent')
  })
})

describe('runRules', () => {
  it('returns no findings for a clean translation', () => {
    expect(check(entry('Save all changes', 'Tüm değişiklikleri kaydet'))).toEqual([])
  })

  it('returns every finding that applies, each with a human-readable message', () => {
    const found = check(entry('Save All %s Changes', 'Tüm Değişiklikleri Kaydet'))
    expect(found.map((f) => f.rule).sort()).toEqual(['placeholder', 'title-case'])
    for (const f of found) expect(f.message.length).toBeGreaterThan(0)
  })
})

describe('tm-conflict rule', () => {
  const withTm = (e: AuditEntry, pairs: Array<[string, string]>) => {
    const tm = new Map<string, readonly string[]>(pairs.map(([msgid, target]) => [tmKey(msgid), [target]]))
    const ctx = buildRuleContext({ locale: 'tr', glossary: GLOSSARY, nplurals: 2, entries: [e], tm })
    return runRules(e, ctx)
  }

  /**
   * Real examples from a submission: the memory disagreeing is strong evidence
   * and not a verdict, because either side can be the wrong one.
   */
  it('reports a source the memory translates differently', () => {
    const e = entry('Post', 'Gönderi')
    const found = withTm(e, [['Post', 'Yazı']])
    expect(found.map((f) => f.rule)).toContain('tm-conflict')
    expect(found.find((f) => f.rule === 'tm-conflict')?.message).toContain('Yazı')
  })

  it('is only ever a suspicion, never proof', () => {
    const found = withTm(entry('Post', 'Gönderi'), [['Post', 'Yazı']])
    expect(found.find((f) => f.rule === 'tm-conflict')?.severity).toBe('suspect')
  })

  it('says nothing when the memory agrees', () => {
    expect(withTm(entry('Post', 'Yazı'), [['Post', 'Yazı']]).map((f) => f.rule)).not.toContain('tm-conflict')
  })

  // 138 of 474 differences on a real file were only these. Reporting them would
  // have buried the 336 that mattered.
  it('ignores a difference of case, spacing or a trailing stop', () => {
    for (const [submitted, approved] of [
      ['Değer girin', 'değer girin'],
      ['Değer  girin', 'Değer girin'],
      ['Değer girin.', 'Değer girin'],
      ['Değer girin:', 'Değer girin'],
    ]) {
      expect(withTm(entry('Enter value', submitted), [['Enter value', approved]]).map((f) => f.rule)).not.toContain(
        'tm-conflict',
      )
    }
  })

  it('says nothing about a source the memory has never seen', () => {
    expect(withTm(entry('Zzz qqq', 'Bir şey'), [['Other', 'Başka']]).map((f) => f.rule)).not.toContain('tm-conflict')
  })

  // A caller that never looked is not the same as an empty memory, and the rule
  // must not report on the difference.
  it('says nothing when no memory was resolved at all', () => {
    expect(rules(entry('Post', 'Gönderi'))).not.toContain('tm-conflict')
  })

  // gettext lets the same English mean two things, so context is part of the key.
  it('does not answer for a different context', () => {
    const e = { ...entry('Post', 'Gönderi'), msgctxt: 'verb', key: 'verbPost' }
    const tm = new Map([[tmKey('Post'), ['Yazı']]])
    const ctx = buildRuleContext({ locale: 'tr', glossary: GLOSSARY, nplurals: 2, entries: [e], tm })
    expect(runRules(e, ctx).map((f) => f.rule)).not.toContain('tm-conflict')
  })
})

/**
 * The memory can hold several approved wordings for one source. A submission
 * that matches any of them agrees with the memory, so only one that matches
 * none is a conflict worth reporting.
 */
describe('tm-conflict with alternatives', () => {
  const ctxWith = (tm: Map<string, string[]>) =>
    buildRuleContext({ locale: 'tr', glossary: [], nplurals: 2, entries: [], tm })
  const entry = (msgid: string, msgstr: string) => ({
    key: msgid, msgid, msgstr: [msgstr], comments: [], references: [], fuzzy: false,
  })
  const both = new Map([[tmKey('Scroll to Top'), ['Tepeye kaydır', 'Yukarı kaydır']]])

  it('says nothing when the submission matches one of the approved wordings', () => {
    const findings = runRules(entry('Scroll to Top', 'Yukarı kaydır'), ctxWith(both))
    expect(findings.map((f) => f.rule)).not.toContain('tm-conflict')
  })

  it('reports a submission that matches none of them, and names them', () => {
    const findings = runRules(entry('Scroll to Top', 'Başa dön'), ctxWith(both))
    const conflict = findings.find((f) => f.rule === 'tm-conflict')
    expect(conflict).toBeDefined()
    expect(conflict!.message).toContain('Tepeye kaydır')
    expect(conflict!.message).toContain('Yukarı kaydır')
  })
})

/**
 * A source whose every memory row came from readmes and release notes has no
 * wording chosen for an interface, so a submission differing from it is not
 * evidence of anything. Such rows still settle agreement: matching one is the
 * contributor picking a wording the locale approved somewhere.
 */
describe('tm-conflict with long-text rows', () => {
  const key = tmKey('Scroll to Top')
  const ctxWith = (tm: Map<string, string[]>, tmWeak?: Set<string>) =>
    buildRuleContext({ locale: 'tr', glossary: [], nplurals: 2, entries: [], tm, ...(tmWeak ? { tmWeak } : {}) })
  const entry = (msgid: string, msgstr: string) => ({
    key: msgid, msgid, msgstr: [msgstr], comments: [], references: [], fuzzy: false,
  })
  const conflicts = (msgstr: string, tm: Map<string, string[]>, tmWeak?: Set<string>) =>
    runRules(entry('Scroll to Top', msgstr), ctxWith(tm, tmWeak)).filter((f) => f.rule === 'tm-conflict')

  it('tm-conflict stays quiet when every memory row is low', () => {
    expect(conflicts('Başa dön', new Map([[key, ['Tepeye kaydır', 'Yukarı kaydır']]]), new Set([key]))).toEqual([])
  })

  it('tm-conflict still fires when a normal row exists and the submission matches none', () => {
    // The caller marks a key weak only when every row is low; one normal row
    // keeps it out of the set, and the rule reports as before.
    expect(conflicts('Başa dön', new Map([[key, ['Tepeye kaydır', 'Yukarı kaydır']]]), new Set())).toHaveLength(1)
    expect(conflicts('Başa dön', new Map([[key, ['Tepeye kaydır']]]), new Set([tmKey('Other')]))).toHaveLength(1)
  })

  it('a submission matching a low row is no conflict', () => {
    expect(conflicts('Yukarı kaydır', new Map([[key, ['Tepeye kaydır', 'Yukarı kaydır']]]), new Set())).toEqual([])
    expect(conflicts('Yukarı kaydır', new Map([[key, ['Yukarı kaydır']]]), new Set([key]))).toEqual([])
  })
})

/**
 * A trailing full stop is not a disagreement in any script, so the danda, the
 * Urdu ۔ and the ideographic 。 have to be read like the Latin "." that the
 * rule already ignored. The pairs are approved WooCommerce translations checked
 * against approved WordPress core, except where a case says it was made up.
 */
describe('tm-conflict and the full stop of other scripts', () => {
  const conflicts = (locale: string, msgid: string, submitted: string, approved: string) => {
    const e = { key: msgid, msgid, msgstr: [submitted], comments: [], references: [], fuzzy: false }
    const tm = new Map([[tmKey(msgid), [approved]]])
    return runRules(e, buildRuleContext({ locale, glossary: [], nplurals: 2, entries: [e], tm })).some(
      (f) => f.rule === 'tm-conflict',
    )
  }

  it('ignores a danda where the memory has a Latin stop, or the reverse', () => {
    expect(conflicts('hi', 'Item added.', 'आइटम जोड़ा गया.', 'आइटम जोड़ा गया।')).toBe(false)
    expect(conflicts('pa', 'Item selected.', 'ਚੀਜ਼ ਚੁਣੀ।', 'ਚੀਜ਼ ਚੁਣੀ.')).toBe(false)
  })

  it('ignores a dropped danda, Urdu stop or ideographic stop', () => {
    expect(conflicts('bn', '%1$s and %2$s', '%1$s এবং %2$s', '%1$s এবং %2$s।')).toBe(false)
    // Made up: approved core with its stop dropped.
    expect(conflicts('ur', 'Post updated.', 'پوسٹ اپڈیٹ کر دی گئی', 'پوسٹ اپڈیٹ کر دی گئی۔')).toBe(false)
    expect(conflicts('zh-cn', '%s removed.', '%s 已移除', '%s 已移除。')).toBe(false)
  })

  it('ignores a space before the mark and the fullwidth colon', () => {
    expect(conflicts('bn', 'Write title…', 'শিরোনাম লিখুন…', 'শিরোনাম লিখুন ...')).toBe(false)
    // Made up: approved core with a space typed before the danda.
    expect(conflicts('hi', 'Post updated.', 'पोस्ट अपडेट किया गया ।', 'पोस्ट अपडेट किया गया।')).toBe(false)
    expect(conflicts('zh-cn', 'Parent %s:', '上级 %s:', '上级 %s：')).toBe(false)
  })

  // Made up: approved core with its shad dropped. The shads are not Unicode
  // sentence terminators, so they have to be named.
  it('ignores a dropped Tibetan or Dzongkha shad', () => {
    expect(conflicts('bo', 'Post updated.', 'ཡིག་ཆ་གསར་བསྒྱུར་བྱས', 'ཡིག་ཆ་གསར་བསྒྱུར་བྱས།')).toBe(false)
    expect(conflicts('dz', 'Post updated.', 'ཡིག་ཆ་གསར་བསྒྱུར་འབད་ཡི', 'ཡིག་ཆ་གསར་བསྒྱུར་འབད་ཡི༎')).toBe(false)
  })

  // Made up: a question answered with a statement still says something else,
  // in any script, as "?" against "." already did.
  it('still reports a question mark against a full stop', () => {
    expect(conflicts('hi', 'Disconnect pattern?', 'डिस्कनेक्ट पैटर्न।', 'डिस्कनेक्ट पैटर्न?')).toBe(true)
    expect(conflicts('ur', 'Disconnect pattern?', 'پیٹرن کو منقطع کریں۔', 'پیٹرن کو منقطع کریں؟')).toBe(true)
  })

  // Made up. Neither mark has question or exclamation in its name, but
  // Unicode's notes say they work as one: AAF1 is glossed "question mark", and
  // Pahawh Hmong's VOS THOM and VOS TSHAB CEEB "function as" a question and an
  // exclamation mark.
  it('still reports a question or exclamation mark named as a sign', () => {
    expect(conflicts('mni', 'Delete?', 'ꯃꯨꯠꯊꯠꯀꯅꯤ꫱', 'ꯃꯨꯠꯊꯠꯀꯅꯤ꫰')).toBe(true)
    expect(conflicts('hmn', 'Delete?', 'Rho \u{16B37}', 'Rho')).toBe(true)
    expect(conflicts('hmn', 'Delete!', 'Rho \u{16B38}', 'Rho')).toBe(true)
  })

  // Made up: a different word before the same danda.
  it('still reports a different wording that ends with the same mark', () => {
    expect(conflicts('hi', 'Page updated.', 'पृष्ठ अपडेट किया गया।', 'पेज अपडेट किया गया।')).toBe(true)
  })
})

/**
 * Many letters in Indian scripts have two encodings that render identically:
 * Devanagari ड़ as one code point (U+095C) or ड plus a nukta, Bengali য় the
 * same way (U+09DF), Gurmukhi ਸ਼ (U+0A36). Approved WordPress core carries both
 * for the same word (कड़ी 19 and 23 times), so the rules that compare a
 * translation with other text have to see them as one. The texts below are
 * approved WordPress core and WooCommerce strings, except the last case, which
 * changes the wording on purpose to show a real difference is still reported.
 */
describe('canonically equivalent text', () => {
  const ctx = (locale: string, opts: { glossary?: GlossaryEntry[]; entries?: AuditEntry[]; tm?: Map<string, string[]> } = {}) =>
    buildRuleContext({ locale, glossary: opts.glossary ?? [], nplurals: 2, entries: opts.entries ?? [], ...(opts.tm ? { tm: opts.tm } : {}) })
  const unit = (msgid: string, msgstr: string, key = msgid) => ({ key, msgid, msgstr: [msgstr], comments: [], references: [], fuzzy: false })

  it('finds a glossary term written in the other encoding', () => {
    // The bn glossary writes য় as one code point (U+09DF); the translation as য plus a nukta (U+09BC).
    const glossary = [{ locale: 'bn', sourceTerm: 'media', translation: 'মিডি\u09DFা', partOfSpeech: 'noun' }]
    const e = unit('Failed to load media file.', 'মিডিয\u09BCা ফাইল লোড করতে ব্যর্থ হয\u09BCেছে।')
    expect(runRules(e, ctx('bn', { glossary })).map((f) => f.rule)).not.toContain('glossary')
  })

  it('does not report a memory conflict that is only an encoding', () => {
    const tm = new Map([[tmKey('No results found'), ['কোন ফলাফল পাও\u09DFা যা\u09DFনি']]])
    const e = unit('No results found', 'কোন ফলাফল পাওয\u09BCা যায\u09BCনি')
    expect(runRules(e, ctx('bn', { tm })).map((f) => f.rule)).not.toContain('tm-conflict')
  })

  it('does not count two encodings of one translation as inconsistent', () => {
    const a = unit('Link', 'क\u095Cी')
    const b = { ...unit('Link', 'कड\u093Cी', 'ctxLink'), msgctxt: 'ctx' }
    expect(runRules(a, ctx('hi', { entries: [a, b] })).map((f) => f.rule)).not.toContain('inconsistent')
  })

  // A term stored in both encodings is one approved translation, so a finding
  // that lists it lists it once.
  it('names a glossary translation stored in both encodings once', () => {
    const glossary = [
      { locale: 'bn', sourceTerm: 'media', translation: 'মিডি\u09DFা', partOfSpeech: 'noun' },
      { locale: 'bn', sourceTerm: 'media', translation: 'মিডিয\u09BCা', partOfSpeech: 'noun' },
    ]
    const e = unit('Failed to load media file.', 'ফাইল লোড করতে ব্যর্থ হয\u09BCেছে।')
    const finding = runRules(e, ctx('bn', { glossary })).find((f) => f.rule === 'glossary')
    expect(finding?.message).toBe(`glossary term not used: "media" -> "${'মিডি\u09DFা'.normalize('NFC')}"`)
  })

  it('still reports a translation that differs in more than the encoding', () => {
    const a = unit('Link', 'कड\u093Cी')
    const b = { ...unit('Link', 'लिंक', 'ctxLink'), msgctxt: 'ctx' }
    expect(runRules(a, ctx('hi', { entries: [a, b] })).map((f) => f.rule)).toContain('inconsistent')
  })
})

/**
 * A `.po` line quotes its string, so `\"` in the file is a plain quote in the
 * string. A contributor pasting from a tool that wrote the file's spelling
 * submits a backslash that renders in the UI. Nothing caught it: the four found
 * on a real review were only corrected because the model happened to rewrite
 * those entries for other reasons.
 */
describe('escaping', () => {
  const check = (msgid: string, msgstr: string) => {
    const e = { key: msgid, msgid, msgstr: [msgstr], comments: [], references: [], fuzzy: false }
    return runRules(e, buildRuleContext({ locale: 'tr', glossary: [], nplurals: 2, entries: [e] }))
  }

  it('reports a backslash before a quote that the source spells plainly', () => {
    const findings = check('See <a href="%s">docs</a>', 'Bkz <a href=\\"%s\\">belgeler</a>')
    const escaping = findings.find((f) => f.rule === 'escaping')
    expect(escaping?.severity).toBe('error')
  })

  // The other direction: the source is about the backslash character itself, so
  // dropping it loses the thing the string is describing.
  it('reports a translation that dropped an escape the source carries', () => {
    const findings = check('Passwords may not contain the character "\\".', 'Parola "" karakterini içermemeli.')
    expect(findings.map((f) => f.rule)).toContain('escaping')
  })

  it('says nothing when the two agree', () => {
    expect(check('See <a href="%s">docs</a>', 'Bkz <a href="%s">belgeler</a>').map((f) => f.rule)).not.toContain('escaping')
    expect(check('the character "\\".', 'the "\\" character.').map((f) => f.rule)).not.toContain('escaping')
  })

  it('says nothing about an entry with no quotes at all', () => {
    expect(check('Settings', 'Ayarlar').map((f) => f.rule)).not.toContain('escaping')
  })

  // Universal: it is about how a .po line spells its string, which has nothing
  // to do with a language's orthography.
  it('runs for a locale with no orthography rules of its own', () => {
    const e = { key: 'k', msgid: 'a "b"', msgstr: ['c \\"d\\"'], comments: [], references: [], fuzzy: false }
    const ctx = buildRuleContext({ locale: 'de', glossary: [], nplurals: 2, entries: [e] })
    expect(runRules(e, ctx).map((f) => f.rule)).toContain('escaping')
  })
})

/**
 * Measured over 69,229 approved strings from 66 wp.org projects, which is the
 * test a rule has to pass: firing on work the locale team approved is a false
 * positive by construction.
 */
describe('rules measured against approved work', () => {
  const check = (msgid: string, msgstr: string, locale = 'tr') => {
    const e = { key: msgid, msgid, msgstr: [msgstr], comments: [], references: [], fuzzy: false }
    return runRules(e, buildRuleContext({ locale, glossary: [], nplurals: 2, entries: [e] })).map((f) => f.rule)
  }

  // 326 of 69,229 (0.47%), and the samples are real losses: "Stock
  // availability class." became "Stok durumu".
  describe('punctuation, extended to the end of a sentence', () => {
    it('reports a final stop the translation dropped', () => {
      expect(check('Stock availability class.', 'Stok durumu')).toContain('punctuation')
    })

    it('reports one the translation invented', () => {
      expect(check('Bank account details', 'Banka hesabı ayrıntıları.')).toContain('punctuation')
    })

    /**
     * Presence, not which mark. 27 of the 353 raw hits were an exclamation
     * mark rendered as a full stop, which is the locale's own convention:
     * "deleted successfully!" is approved as "başarıyla silindi."
     */
    it('says nothing when Turkish trades an exclamation for a stop', () => {
      expect(check('Test email sent successfully!', 'Test e-postası başarıyla gönderildi.')).not.toContain('punctuation')
    })

    it('says nothing when neither ends with one', () => {
      expect(check('Save changes', 'Değişiklikleri kaydet')).not.toContain('punctuation')
    })

    /**
     * Many scripts end a sentence with their own mark rather than a Latin full
     * stop: the danda in Hindi, Nepali and Bengali, 。 in Japanese and Chinese,
     * ؟ in Arabic, ۔ in Urdu, ։ in Armenian, ។ in Khmer, ። in Amharic.
     * In a local measurement over approved WordPress core translations in those
     * ten locales, a check that only knew ".!?" reported 18,148 correct endings
     * as dropped stops. Each case below is an approved core string.
     */
    it.each([
      ['hi', 'Please contact your site administrator.', 'कृपया अपने साइट प्रशासक से संपर्क करें।'],
      ['ne', 'Please contact your site administrator.', 'कृपया आफ्नो साइट प्रशासकलाई सम्पर्क गर्नुहोस्।'],
      ['bn', 'Failed to load media file.', 'মিডিয়া ফাইল লোড করতে ব্যর্থ হয়েছে।'],
      ['ja', 'Please contact your site administrator.', 'サイト管理者にお問い合わせください。'],
      ['zh-cn', 'Please contact your site administrator.', '请联系您的站点管理员。'],
      ['ar', 'Use images attached to the post?', 'هل تريد استخدام الصور المرفقة بالمقالة؟'],
      ['ur', 'Protect your site from spam.', 'اپنی سائٹ کو اسپیم سے محفوظ رکھیں۔'],
      ['hy', 'Posts page updated.', 'Գրառումների էջը թարմացված է։'],
      ['km', 'There was an error installing fonts.', 'មានកំហុសមួយកើតឡើងនៅពេលកំពុងដំឡើងហ្វុងអក្សរ។'],
      ['am', 'Delete selection.', 'ምርጫ ሰርዝ።'],
    ])('accepts the %s sentence mark as the end of a sentence', (locale, msgid, msgstr) => {
      expect(check(msgid, msgstr, locale)).not.toContain('punctuation')
    })

    // The same marks count the other way: a danda on a label the source leaves
    // open is a sentence the translation invented, as with a Latin stop above.
    // 272 approved strings in those locales do this; this one is from core.
    it('reports a danda the source does not have', () => {
      expect(check('Term ID', 'टर्म आईडी।', 'hi')).toContain('punctuation')
    })
  })

  // 15 of 69,229 (0.02%). A dropped line in an email body is structure, not
  // whitespace, and cannot be put back by anything mechanical.
  describe('line-breaks', () => {
    it('reports a lost line', () => {
      expect(check('--\nThe Team\nhttps://example.org', 'Ekip\nhttps://example.org')).toContain('line-breaks')
    })

    it('says nothing when the count matches', () => {
      expect(check('Howdy,\n\nA request', 'Merhaba,\n\nBir istek')).not.toContain('line-breaks')
    })

    // Universal: an email body has the same shape in every language.
    it('runs outside Turkish too', () => {
      expect(check('a\nb', 'c', 'de')).toContain('line-breaks')
    })
  })

  // 89 of 69,229 (0.13%), nearly all of them labels the guide would write with
  // "ve": "Etkinleştir & Kaydet", "Tarih & Saat".
  describe('ampersand', () => {
    it('reports an ampersand carried into the translation', () => {
      expect(check('Activate & Save', 'Etkinleştir & Kaydet')).toContain('ampersand')
    })

    it('reports the encoded form too', () => {
      expect(check('Date &amp; Time', 'Tarih &amp; Saat')).toContain('ampersand')
    })

    it('says nothing once it is written as a word', () => {
      expect(check('Date & Time', 'Tarih ve Saat')).not.toContain('ampersand')
    })

    // Entities and query strings are not the conjunction.
    it('leaves entities and URLs alone', () => {
      expect(check('&hellip; and &#8220;quoted&#8221;', '&hellip; ve &#8220;alıntı&#8221;')).not.toContain('ampersand')
      expect(check('See <a href="?a=1&b=2">docs</a>', '<a href="?a=1&b=2">belgeler</a> bakın')).not.toContain('ampersand')
    })

    // Turkish only: the rule is a convention of this locale, not of gettext.
    it('does not run for a locale that has not asked for it', () => {
      expect(check('Date & Time', 'Datum & Zeit', 'de')).not.toContain('ampersand')
    })
  })

  // 3 of 69,229. Turkish writes the sign before the number, closed up.
  describe('number-format', () => {
    it('reports a space between the percent sign and its number', () => {
      expect(check('25% off', '% 25 indirim')).toContain('number-format')
    })

    it('says nothing about the closed-up form', () => {
      expect(check('25% off', '%25 indirim')).not.toContain('number-format')
    })

    // A placeholder is not a percentage.
    it('leaves placeholders alone', () => {
      expect(check('%s items and %d more', '%s öge ve %d tane daha')).not.toContain('number-format')
    })
  })
})

/**
 * A plural entry has a source per number and a form per number, and most rules
 * read the first form against the singular only.
 */
describe('rules over every plural form', () => {
  const TR = 'nplurals=2; plural=(n > 1);'
  const RU = 'nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2);'
  const found = (forms: string[], msgid: string, msgidPlural: string, header: string | undefined = TR, glossary = GLOSSARY) => {
    const e = entry(msgid, forms, { msgidPlural })
    const distribution = pluralDistribution(header, forms.length)
    const ctx = buildRuleContext({
      locale: 'tr',
      glossary,
      nplurals: forms.length,
      entries: [e],
      ...(distribution ? { pluralDistribution: distribution } : {}),
    })
    return runRules(e, ctx)
  }

  it('checks the tags of a later form', () => {
    const [finding] = found(['<b>%d</b> dosya', '%d dosya'], '<b>%d</b> file', '<b>%d</b> files')
    expect(finding).toEqual({ rule: 'html', severity: 'error', message: 'HTML tags differ from the source: <b> (msgstr[1])' })
  })

  it('checks a later form against the plural source', () => {
    expect(found(['Bir dosya:', '%d dosya.'], 'One file:', '%d files.')).toEqual([])
    expect(found(['Bir dosya:', '%d dosya'], 'One file:', '%d files.').map((f) => f.rule)).toEqual(['punctuation'])
  })

  // Turkish shows the first form for 0 too, and Russian for 21, so it may be
  // written after either source.
  it('takes either source for the form that serves one', () => {
    expect(found(['%d dosya.', '%d dosya.'], '%d file', '%d files.')).toEqual([])
    expect(found(['%d a.', '%d b.', '%d c.'], '%d file', '%d files.', RU)).toEqual([])
  })

  it('names a fault every form has once', () => {
    expect(found(['%d dosya', '%d dosya'], '<b>%d</b> file', '<b>%d</b> files').map((f) => f.message)).toEqual([
      'HTML tags differ from the source: <b>',
    ])
  })

  it('checks glossary terms in a later form', () => {
    expect(found(['%d kitap', '%d eser'], '%d book', '%d books').map((f) => f.message)).toEqual(['glossary term not used: "book" -> "kitap"'])
    expect(found(['%d kitap', '%d kitap'], '%d book', '%d books')).toEqual([])
  })

  it('reports a later form left in English', () => {
    expect(found(['%d dosya', '%d files'], '%d file', '%d files').map((f) => f.rule)).toEqual(['untranslated'])
  })

  // The repair gives a form one source's edges, so the rule may not then ask
  // for the other's.
  it('accepts the edges of either source on every form', () => {
    expect(found(['%d dosya', '%d dosya '], '%d file', '%d files ')).toEqual([])
    expect(found(['%d dosya', '%d dosya'], '%d file', '%d files ')).toEqual([])
    expect(found(['%d dosya', ' %d dosya'], '%d file', '%d files ').map((f) => f.rule)).toEqual(['whitespace'])
  })
})
