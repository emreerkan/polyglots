import { describe, expect, it } from 'vitest'
import { parseLocaleRules, RulesFileError, rulesFingerprint } from '../../src/rules/load.js'

const parse = (text: string) => parseLocaleRules(text, '/x/tr_TR.yaml')
const error = (text: string) => {
  try { parse(text) } catch (e) { return e as RulesFileError }
  throw new Error('expected a RulesFileError')
}

describe('schema 4', () => {
  it('reads glossaryForms', () => {
    expect(parse('schema: 4\nglossaryForms:\n  onaylamak: [onayla]\n  kırpmak: [kırp]\n').glossaryForms).toEqual({
      onaylamak: ['onayla'],
      kırpmak: ['kırp'],
    })
  })

  it.each(['schema: 3\n', 'schema: 2\n', ''])('refuses glossaryForms under %j', (head) => {
    expect(error(`${head}glossaryForms: { onaylamak: [onayla] }`).message).toContain('needs schema: 4 at the top of the file')
  })

  it('still reads a schema 3 file', () => expect(parse('schema: 3\nnames: { order: family-first }').names).toEqual({ order: 'family-first' }))

  // Counted as the glossary check counts a wording, so हटा, two letters and a
  // vowel sign, is long enough.
  it('takes a form of three characters and refuses a shorter one', () => {
    expect(parse('schema: 4\nglossaryForms: { हटाएँ: [हटा] }').glossaryForms).toEqual({ हटाएँ: ['हटा'] })
    expect(error('schema: 4\nglossaryForms:\n  etmek: [ede, et]\n').message).toMatch(/glossaryForms.*"et" is shorter than 3 letters/)
  })

  // Neither spaces nor the marks the check takes out of Arabic text count, or
  // what is left to look for would be found in almost anything.
  it.each(['" et "', '"قِف"', '"ًٌٍ"', '""'])('refuses %s as too short', (form) => {
    expect(error(`schema: 4\nglossaryForms: { etmek: [${form}] }`).message).toContain('is shorter than 3 letters')
  })

  it.each(['onaylamak: onayla', 'onaylamak: [5]', '" ": [onayla]'])('refuses { %s }', (body) => {
    expect(() => parse(`schema: 4\nglossaryForms: { ${body} }`)).toThrow(RulesFileError)
  })

  it('reads an empty map, or a term without forms, as nothing set', () => {
    for (const body of ['{}', '{ onaylamak: [] }']) {
      const rules = parse(`schema: 4\nglossaryForms: ${body}`)
      expect(rules.glossaryForms).toBeUndefined()
      expect(rulesFingerprint(rules)).toBe('')
    }
  })

  it('changes the fingerprint, and changes it again with the forms', () => {
    const plain = rulesFingerprint(parse('schema: 4\n'))
    const one = rulesFingerprint(parse('schema: 4\nglossaryForms: { onaylamak: [onayla] }'))
    const two = rulesFingerprint(parse('schema: 4\nglossaryForms: { onaylamak: [onayla, onay] }'))
    expect(new Set([plain, one, two]).size).toBe(3)
  })
})
