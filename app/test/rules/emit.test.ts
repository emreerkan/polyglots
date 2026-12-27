import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { emitRulesYaml, emptyBuilderState, stateFromRules, type BuilderState } from '../../src/rules/emit.js'
import { parseRulesText } from '../../src/rules/parse.js'
import { parseLocaleRules } from '../../src/rules/load.js'
import { localeRulesSchema } from '../../src/rules/schema.js'
import { parse as parseYaml } from 'yaml'

// The published tr_TR file, copied from polyglots-data (locales/tr_TR/rules.yaml
// at 2fc967a). Unlike tr_TR.yaml, which is the old pack and nothing else, this
// is what "Start from the published rules" loads, comments, formality and all.
const published = readFileSync(new URL('../fixtures/locale/tr_TR.published.yaml', import.meta.url), 'utf8')

const parse = (text: string) => parseRulesText(text, 'tr_TR.rules.yaml')

function full(): BuilderState {
  return {
    ...emptyBuilderState('es_ES'),
    enable: ['title-case'],
    disable: ['untranslated'],
    glossaryStemRatio: 0.6,
    formality: 'informal',
    register: { audit: '- Address the reader as tú.', translate: '- Use tú.' },
    capitalization: '- {language} uses sentence case.\n- Brand names keep their casing.\n',
    guidance: 'Buttons are verbs.\nKeep it short.',
    properNouns: { always: ['España', 'Unión Europea'], dateOnly: ['Lunes'] },
    mistakes: [
      { wrong: 'loguear', right: 'iniciar sesión', note: 'RAE' },
      { wrong: 'cliquear', right: '', note: '' },
    ],
    patterns: [
      { mode: 'text', value: 'blog', level: 'hint', replace: '', ignoreCase: false, whenSource: '', whenNotSource: 'blog', note: 'Use "sitio"' },
      { mode: 'find', value: "\\s+'", level: 'fix', replace: "'", ignoreCase: true, whenSource: "'", whenNotSource: '', note: '' },
      { mode: 'find', value: '[Ee]-?mail', level: 'error', replace: '', ignoreCase: false, whenSource: '', whenNotSource: '', note: 'correo' },
    ],
    sentenceEnd: { answers: [{ text: '。', source: '\\.' }, { text: '!', source: '' }], unmarked: true, notEnding: '\\.\\.$' },
  }
}

describe('emitRulesYaml', () => {
  it('writes a file the app reads back with every value the builder held', () => {
    const yaml = emitRulesYaml(full())
    expect(yaml).toMatch(/^schema: 2$/m)
    expect(parse(yaml)).toEqual({
      schema: 2,
      rules: { enable: ['title-case'], disable: ['untranslated'] },
      glossaryStemRatio: 0.6,
      properNouns: { always: ['España', 'Unión Europea'], dateOnly: ['Lunes'] },
      patterns: [
        { kind: 'mistake', text: 'loguear', right: 'iniciar sesión', level: 'hint', ignoreCase: true, note: 'RAE' },
        { kind: 'mistake', text: 'cliquear', level: 'hint', ignoreCase: true },
        { kind: 'pattern', text: 'blog', level: 'hint', ignoreCase: true, whenNotSource: 'blog', note: 'Use "sitio"' },
        { kind: 'pattern', find: "\\s+'", replace: "'", level: 'fix', ignoreCase: true, whenSource: "'" },
        { kind: 'pattern', find: '[Ee]-?mail', level: 'error', ignoreCase: false, note: 'correo' },
      ],
      guidance: 'Buttons are verbs.\nKeep it short.',
      capitalization: '- {language} uses sentence case.\n- Brand names keep their casing.\n',
      register: { audit: '- Address the reader as tú.', translate: '- Use tú.' },
      formality: 'informal',
      sentenceEnd: { answers: [{ text: '。', source: '\\.' }, { text: '!' }], unmarked: true, notEnding: '\\.\\.$' },
    })
  })

  it('passes the probe rules check runs', () => {
    expect(() => parseLocaleRules(emitRulesYaml(full()), 'es_ES.rules.yaml', { probe: true })).not.toThrow()
  })

  it('writes the published tr_TR rules back to the same value', () => {
    const before = parse(published)
    const again = parse(emitRulesYaml(stateFromRules(before, 'tr_TR')))
    expect(again).toEqual(before)
  })

  // Polyglots 1.1 refuses schema 3, so a file is declared 3 only when it
  // uses something from it.
  it('declares schema 3 only for a dateTime or the date-format rule', () => {
    expect(emitRulesYaml(full())).toMatch(/^schema: 2$/m)
    expect(emitRulesYaml({ ...emptyBuilderState(''), disable: ['date-format'] })).toMatch(/^schema: 3$/m)
    const yaml = emitRulesYaml({
      ...emptyBuilderState('tr_TR'),
      dateTime: { clock: '24h', order: 'dmy', formats: [{ source: 'F j, Y', target: 'j F Y' }, { source: 'g:i a', target: 'H:i' }, { source: ' ', target: 'x' }] },
    })
    expect(yaml).toMatch(/^schema: 3$/m)
    expect(yaml).toContain("'g:i a': 'H:i'")
    expect(parse(yaml).dateTime).toEqual({ clock: '24h', order: 'dmy', formats: { 'F j, Y': 'j F Y', 'g:i a': 'H:i' } })
  })

  it('declares schema 3 for a name order, and keeps the one it started from', () => {
    const yaml = emitRulesYaml({ ...emptyBuilderState('ja'), names: { order: 'family-first' } })
    expect(yaml).toMatch(/^schema: 3$/m)
    expect(parse(yaml).names).toEqual({ order: 'family-first' })
    const before = parse('schema: 3\nnames:\n  order: family-first\n')
    expect(parse(emitRulesYaml(stateFromRules(before, 'ja')))).toEqual(before)
  })

  it('keeps the dateTime of the rules it started from', () => {
    const before = parse("schema: 3\ndateTime:\n  clock: 24h\n  formats:\n    'M j': 'j M'\n")
    expect(parse(emitRulesYaml(stateFromRules(before, 'tr_TR')))).toEqual(before)
  })

  // A key the builder does not hold is lost on "Start from the published
  // rules", and the file that comes out is valid, so nobody is told. That
  // happened with glossaryForms, so a key added to the schema fails here
  // until this file has it and the builder carries it.
  it('keeps every section the schema has', () => {
    const every = [
      'schema: 5',
      'rules: { enable: [title-case], disable: [untranslated] }',
      'glossaryStemRatio: 0.6',
      'properNouns: { always: [Ankara], dateOnly: [Pazartesi] }',
      'mistakes: [{ wrong: herşey, right: her şey }]',
      "patterns: [{ find: '\\s{2,}', level: hint, note: One space }]",
      'guidance: Buttons are verbs.',
      'capitalization: "- Sentence case.\\n"',
      'register: { audit: a, translate: b }',
      'formality: formal',
      'sentenceEnd: { unmarked: true }',
      'dateTime: { clock: 24h }',
      'names: { order: family-first }',
      'glossaryForms: { onaylamak: [onayla] }',
      'existingTranslations: review',
    ].join('\n')
    expect(Object.keys(parseYaml(every)).sort()).toEqual(Object.keys(localeRulesSchema.shape).sort())
    const before = parse(every)
    expect(parse(emitRulesYaml(stateFromRules(before, 'tr_TR')))).toEqual(before)
  })

  it('writes glossary forms as the docs do, under the schema they need', () => {
    const yaml = emitRulesYaml({
      ...emptyBuilderState('tr_TR'),
      glossaryForms: [
        { wording: 'onaylamak', forms: ['onayla'] },
        { wording: ' kırpmak ', forms: ['kırp', ' kırpı ', ''] },
      ],
    })
    expect(yaml).toMatch(/^schema: 4$/m)
    expect(yaml).toContain('glossaryForms:\n  onaylamak: [onayla]\n  kırpmak: [kırp, kırpı]\n')
  })

  // An object holds a key once, so the first of two rows for one translation
  // would go missing without a word.
  it('joins two rows for the same glossary translation', () => {
    const yaml = emitRulesYaml({
      ...emptyBuilderState(''),
      glossaryForms: [
        { wording: 'kırpmak', forms: ['kırp'] },
        { wording: 'kırpmak ', forms: ['kırpı', 'kırp'] },
      ],
    })
    expect(parse(yaml).glossaryForms).toEqual({ kırpmak: ['kırp', 'kırpı'] })
  })

  it('leaves out a glossary row with a side still empty, and the schema it would need', () => {
    const yaml = emitRulesYaml({
      ...emptyBuilderState(''),
      glossaryForms: [
        { wording: 'onaylamak', forms: [' '] },
        { wording: ' ', forms: ['onayla'] },
      ],
    })
    expect(parse(yaml)).toEqual({ schema: 2, patterns: [] })
  })

  it('writes an empty builder as a valid file that sets nothing', () => {
    const yaml = emitRulesYaml(emptyBuilderState('tr_TR'))
    expect(parse(yaml)).toEqual({ schema: 2, patterns: [] })
    expect(yaml).toContain('tr_TR')
  })

  it('writes one register line when both prompts share it', () => {
    const yaml = emitRulesYaml({ ...emptyBuilderState(''), register: { audit: '- Use du.', translate: '- Use du.' } })
    expect(yaml).toMatch(/^register: .*Use du/m)
    expect(parse(yaml).register).toEqual({ audit: '- Use du.', translate: '- Use du.' })
  })

  it('leaves out blank fields and blank list rows', () => {
    const yaml = emitRulesYaml({
      ...emptyBuilderState(''),
      guidance: '   ',
      capitalization: '\n',
      properNouns: { always: ['', ' '], dateOnly: [] },
      mistakes: [{ wrong: ' ', right: 'x', note: '' }],
      patterns: [{ mode: 'find', value: '', level: 'hint', replace: '', ignoreCase: false, whenSource: '', whenNotSource: '', note: 'n' }],
      sentenceEnd: { answers: [{ text: '', source: '' }], unmarked: false, notEnding: '' },
    })
    expect(parse(yaml)).toEqual({ schema: 2, patterns: [] })
  })

  // The app matches a literal as a substring, with no word boundaries, so the
  // spaces at its edges are what it looks for: ' :' is a space before a colon,
  // and ':' would be every colon in every translation.
  it('writes literal text, mistakes and conditions with their edge spaces', () => {
    const yaml = emitRulesYaml({
      ...emptyBuilderState('fr_FR'),
      mistakes: [{ wrong: ' ki ', right: ' ', note: '' }],
      patterns: [{ mode: 'text', value: ' :', level: 'hint', replace: '', ignoreCase: false, whenSource: ' :', whenNotSource: ' ki ', note: '' }],
    })
    expect(yaml).toContain("wrong: ' ki '")
    expect(yaml).toContain("text: ' :'")
    expect(parse(yaml).patterns).toEqual([
      { kind: 'mistake', text: ' ki ', level: 'hint', ignoreCase: true },
      { kind: 'pattern', text: ' :', level: 'hint', ignoreCase: true, whenSource: ' :', whenNotSource: ' ki ' },
    ])
  })

  it('writes guidance and capitalization as block text', () => {
    const yaml = emitRulesYaml(full())
    expect(yaml).toMatch(/^capitalization: \|\n {2}- \{language\} uses sentence case\.$/m)
    expect(yaml).toMatch(/^guidance: \|-?\n {2}Buttons are verbs\.$/m)
  })

  it('keeps a line too long to fold on one line', () => {
    const note = 'x '.repeat(80).trim()
    const yaml = emitRulesYaml({ ...emptyBuilderState(''), mistakes: [{ wrong: 'a', right: '', note }] })
    expect(yaml).toContain(`note: ${note}`)
  })
})

describe('stateFromRules', () => {
  it('splits mistakes from patterns and keeps the form fields', () => {
    const state = stateFromRules(parse(emitRulesYaml(full())), 'es_ES')
    expect(state).toEqual(full())
  })
})
