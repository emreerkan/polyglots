import { describe, expect, it } from 'vitest'
import { auditEntries } from '../../src/audit/audit.js'
import { removeInvisible } from '../../src/audit/invisible.js'
import { buildRuleContext, runRules } from '../../src/audit/rules/index.js'
import type { AuditEntry, Locale } from '../../src/types.js'
import { useLocaleFixture } from '../locale-fixture.js'

useLocaleFixture('tr_TR.yaml')

const LRM = '\u200E'
const RLM = '\u200F'
const ZWSP = '\u200B'
const ZWNJ = '\u200C'
const ZWJ = '\u200D'
const WJ = '\u2060'
const BOM = '\uFEFF'
const RLE = '\u202B'
const PDF = '\u202C'
const TAG_A = '\u{E0041}'

const strip = (locale: Locale, msgid: string, ...forms: string[]) => removeInvisible(msgid, forms, locale)

describe('removeInvisible', () => {
  // Each one found in tr_TR core strings that had reached Current.
  it('removes what the Turkish core strings carried', () => {
    expect(strip('tr', 'Read <a>the guide</a>', `Bkz. ${LRM}<a>kılavuz${LRM}</a>`)?.forms).toEqual(['Bkz. <a>kılavuz</a>'])
    expect(strip('tr', 'Resize', `Yeniden boyutlandır${WJ}`)?.forms).toEqual(['Yeniden boyutlandır'])
    expect(strip('tr', 'Theme Starter Content', `Tema Başlangıç ${ZWSP}${ZWSP}İçeriği`)?.forms).toEqual(['Tema Başlangıç İçeriği'])
  })

  // At the edges the whitespace repair took it as whitespace; in the middle
  // nothing did.
  it('removes a byte order mark wherever it is', () => {
    expect(strip('sv', 'Save settings', `${BOM}Spara${BOM} inställningar`)?.forms).toEqual(['Spara inställningar'])
  })

  it('removes tag characters in every locale', () => {
    expect(strip('ar', 'Save', `حفظ${TAG_A}`)?.forms).toEqual(['حفظ'])
  })

  it('names each code point it removed and how many times', () => {
    expect(strip('tr', 'A <b>b</b>', `A ${LRM}<b>b${LRM}</b>${WJ}`)?.note).toBe(
      'removed invisible characters the source does not have: U+200E (left-to-right mark) ×2, U+2060 (word joiner)',
    )
  })

  // An emoji is drawn as one picture only with its joiners and tags: removing
  // them is not invisible, it splits 👩‍💻 into 👩💻 and turns England's flag
  // into a black one. art-xemoji is a wp.org locale written entirely in emoji.
  it('keeps the joiners and tags that make an emoji, though the source has none', () => {
    expect(strip('art-xemoji', 'Developer', `👩${ZWJ}💻`)).toBeUndefined()
    expect(strip('tr', 'Developer', `👩🏽${ZWJ}💻 Geliştirici`)).toBeUndefined()
    expect(strip('tr', 'Love', `❤\uFE0F${ZWJ}🔥`)).toBeUndefined()
    expect(strip('tr', 'Hello', 'Merhaba 🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}')).toBeUndefined()
  })

  it('still removes a joiner or a tag that is not part of an emoji', () => {
    expect(strip('tr', 'Save', `Kay${ZWJ}det 💻`)?.forms).toEqual(['Kaydet 💻'])
    expect(strip('tr', 'Save', `Kaydet${TAG_A}`)?.forms).toEqual(['Kaydet'])
  })

  // The plural source can hold what the singular does not.
  it('keeps a character the plural source has', () => {
    expect(removeInvisible(`%d file`, [`%d dosya`, `%d${ZWSP}dosya`], 'tr', `%d${ZWSP}files`)).toBeUndefined()
  })

  it('keeps a character the source has', () => {
    expect(strip('tr', `👨${ZWJ}💻 Developer`, `👨${ZWJ}💻 Geliştirici`)).toBeUndefined()
    expect(strip('tr', `a${ZWSP}b`, `a${ZWSP}b`)).toBeUndefined()
  })

  // Direction marks and embeddings are how RTL translators order mixed text.
  it('keeps direction marks and embeddings in a right-to-left locale', () => {
    expect(strip('ar', 'Version %s', `الإصدار ${LRM}%s${RLM}`)).toBeUndefined()
    expect(strip('he', 'Version %s', `גרסה ${RLE}%s${PDF}`)).toBeUndefined()
    expect(strip('fa-af', 'Version %s', `نسخه ${LRM}%s`)).toBeUndefined()
  })

  // Punjabi is written in Gurmukhi in pa and in Shahmukhi, right to left, in pa-pk.
  it('decides direction by the slug before the language', () => {
    expect(strip('pa-pk', 'Version %s', `ورژن ${LRM}%s`)).toBeUndefined()
    expect(strip('pa', 'Version %s', `ਵਰਜਨ ${LRM}%s`)?.forms).toEqual(['ਵਰਜਨ %s'])
  })

  it('removes direction marks and embeddings in a left-to-right locale', () => {
    expect(strip('de', 'Version %s', `Version ${RLE}%s${PDF}${RLM}`)?.forms).toEqual(['Version %s'])
  })

  // Persian spells words with ZWNJ; Hindi and the other Indic scripts need
  // both joiners to choose a letter's form.
  it('keeps joiners where the script needs them and removes them elsewhere', () => {
    expect(strip('fa', 'Messages', `پیام${ZWNJ}ها`)).toBeUndefined()
    expect(strip('hi', 'Messages', `क्${ZWJ}ष`)).toBeUndefined()
    expect(strip('bn-in', 'Messages', `র${ZWNJ}্য`)).toBeUndefined()
    expect(strip('tr', 'Messages', `Mesaj${ZWNJ}lar`)?.forms).toEqual(['Mesajlar'])
  })

  // Thai, Lao, Khmer and Burmese leave no spaces between words, and the zero
  // width space is where a line may break.
  it('keeps zero width spaces where the script breaks words with them', () => {
    expect(strip('th', 'Save settings', `บันทึก${ZWSP}การตั้งค่า`)).toBeUndefined()
    expect(strip('mya', 'Save settings', `သိမ်း${ZWSP}ဆည်း`)).toBeUndefined()
  })

  it('removes a word joiner and a byte order mark even where other marks are kept', () => {
    expect(strip('ar', 'Save', `حفظ${WJ}`)?.forms).toEqual(['حفظ'])
    expect(strip('th', 'Save', `${BOM}บันทึก`)?.forms).toEqual(['บันทึก'])
  })

  it('repairs every plural form and leaves empty ones empty', () => {
    expect(strip('tr', '%d file', `%d dosya${LRM}`, '')?.forms).toEqual(['%d dosya', ''])
  })

  // Emptying it would turn a broken translation into a missing one, silently.
  it('leaves a translation that is nothing but invisible characters for the rule', () => {
    expect(strip('tr', 'Save', `${LRM}${WJ}`)).toBeUndefined()
  })

  it('returns nothing when there is nothing to remove', () => {
    expect(strip('tr', 'Save', 'Kaydet')).toBeUndefined()
  })
})

const entry = (msgid: string, msgstr: string): AuditEntry => ({ key: msgid, msgid, msgstr: [msgstr], comments: [], references: [], fuzzy: false })
const rules = (locale: Locale, e: AuditEntry) => runRules(e, buildRuleContext({ locale, glossary: [], nplurals: 2, entries: [e] }))

describe('the invisible rule', () => {
  it('reports a character the repair would remove', () => {
    expect(rules('tr', entry('Save', `Kay${LRM}det`))).toContainEqual({
      rule: 'invisible',
      severity: 'error',
      message: 'invisible character the source does not have: U+200E (left-to-right mark)',
    })
  })

  it('says nothing about a mark the locale uses', () => {
    expect(rules('ar', entry('Version %s', `الإصدار ${LRM}%s`)).map((f) => f.rule)).not.toContain('invisible')
  })
})

describe('a review', () => {
  // The repair needs no model, so a rules-only run makes it too.
  it('removes the characters before the rules judge the entry, without AI', async () => {
    const [verdict] = await auditEntries({
      locale: 'tr',
      nplurals: 2,
      glossary: [],
      entries: [entry('Resize from top-right corner', `Sağ üst köşeden yeniden boyutlandır${WJ}`)],
      noAi: true,
    })
    expect(verdict?.text).toEqual(['Sağ üst köşeden yeniden boyutlandır'])
    expect(verdict?.repairedBy).toBe('rules')
    expect(verdict?.findings).toContainEqual({
      rule: 'repaired',
      severity: 'suspect',
      message: 'removed invisible characters the source does not have: U+2060 (word joiner)',
    })
    expect(verdict?.findings.map((f) => f.rule)).not.toContain('invisible')
  })

  // A byte order mark at either end is whitespace to JavaScript, so the
  // whitespace repair would take it, and name it wrongly, if it ran first.
  it('names a byte order mark at the start as an invisible character, not whitespace', async () => {
    const [verdict] = await auditEntries({ locale: 'sv', nplurals: 2, glossary: [], entries: [entry('Save', `${BOM}Spara`)], noAi: true })
    expect(verdict?.text).toEqual(['Spara'])
    const messages = verdict?.findings.map((f) => f.message) ?? []
    expect(messages).toContain('removed invisible characters the source does not have: U+FEFF (byte order mark)')
    expect(messages).not.toContain('whitespace restored to match the source')
  })
})
