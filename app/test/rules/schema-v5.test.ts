import { describe, expect, it } from 'vitest'
import { parseLocaleRules, RulesFileError, rulesFingerprint } from '../../src/rules/load.js'
import { emitRulesYaml, emptyBuilderState, stateFromRules } from '../../src/rules/emit.js'
import { diffRules } from '../../src/commands/rules-fetch.js'

const parse = (text: string) => parseLocaleRules(text, '/x/ru_RU.yaml')
const error = (text: string) => {
  try { parse(text) } catch (e) { return e as RulesFileError }
  throw new Error('expected a RulesFileError')
}
const SET = 'schema: 5\nexistingTranslations: review\n'

describe('schema 5', () => {
  it('reads existingTranslations', () => expect(parse(SET).existingTranslations).toBe('review'))

  it.each([4, 3, 2])('refuses it under schema %i', (n) => {
    expect(error(`schema: ${n}\nexistingTranslations: review\n`).message).toContain('needs schema: 5 at the top of the file')
  })

  // Trusting them is the key left out. A second word for it would make a file
  // need schema 5 to say what every older polyglots does anyway.
  it.each(['trust', 'true', 'Review'])('refuses the value %s', (value) => {
    expect(() => parse(`schema: 5\nexistingTranslations: ${value}\n`)).toThrow(RulesFileError)
  })

  it('has a fingerprint of its own, and none without the key', () => {
    expect(rulesFingerprint(parse('schema: 5\n'))).toBe('')
    expect(rulesFingerprint(parse(SET))).not.toBe('')
  })

  it('is written by the builder under schema 5, and nothing else is', () => {
    const yaml = emitRulesYaml(stateFromRules(parse(SET), 'ru_RU'))
    expect(yaml).toContain('schema: 5')
    expect(parse(yaml)).toEqual(parse(SET))
    expect(emitRulesYaml({ ...emptyBuilderState('ru_RU'), glossaryForms: [{ wording: 'удалить', forms: ['удали'] }] })).toContain('schema: 4')
  })

  it('is in what rules fetch says would change', () => {
    expect(diffRules(parse('schema: 4\n'), parse(SET))).toContain('existingTranslations changed: review')
    expect(diffRules(parse(SET), parse('schema: 4\n'))).toContain('existingTranslations removed')
    expect(diffRules(parse(SET), parse(SET)).join()).not.toContain('existingTranslations')
  })
})
