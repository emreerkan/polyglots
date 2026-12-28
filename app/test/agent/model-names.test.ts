import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agyModelLabel, isModelId, parseAgyModels } from '../../src/agent/model-names.js'

// What `agy models` printed on 1.6.4, on 2026-12-28.
const LIST = readFileSync(join(import.meta.dirname, '../fixtures/agent-models/agy-1.6.4.tsv'), 'utf8')

describe('the list of agy models', () => {
  it('has an id and a name on each line', () => {
    const models = parseAgyModels(LIST)
    expect(models).toHaveLength(23)
    expect(models[14]).toEqual({ id: 'gemini-4-hydrogen-low', name: 'Gemini Hydrogen (Low)' })
  })

  it('leaves out what is no such line, and says a model once', () => {
    expect(parseAgyModels('Fetching available models...\r\ngemini-a-low\tA (Low)\r\ngemini-a-low\tA (Low)\n--evil\tEvil\na b\tSpace\nid\t\n\n')).toEqual([
      { id: 'gemini-a-low', name: 'A (Low)' },
    ])
  })
})

describe('the name an engine id records for a model of antigravity', () => {
  // agy's own settings held these names, and existing verdicts stand under them.
  it.each([
    ['gemini-4-hydrogen-low', 'Gemini 4 Hydrogen (Low)'],
    ['gemini-4-argon-low', 'Gemini 4 Argon (Low)'],
    ['gemini-3-8-flash-medium', 'Gemini 3.8 Flash (Medium)'],
    ['gemini-3.8-flash-low', 'Gemini 3.8 Flash (Low)'],
  ])('is for %s the one that agy keeps in its settings', (id, name) => {
    expect(agyModelLabel(id)).toBe(name)
  })

  // For these the list prints the version, so the two spellings can be held
  // against each other for every model of the list that has one.
  it('agrees with the list wherever the list names the version', () => {
    for (const { id, name } of parseAgyModels(LIST)) if (id.startsWith('claude-') || id.startsWith('gemini-helium')) expect(agyModelLabel(id)).toBe(name)
  })

  it('is another one for every model of the list', () => {
    const ids = parseAgyModels(LIST).map(({ id }) => id)
    expect(new Set(ids.map(agyModelLabel)).size).toBe(ids.length)
  })

  // An id of a shape that no name is known for stays as it is: it then names
  // its engine for itself, and the worst that comes of it is a review again.
  it.each(['gemini-pro-orchestrator', 'gemini-pro-orchestrator-neon', 'flash', 'my-own-model-low', 'gemini-low', 'gemini-4x-new-low'])('leaves %s as it is', (id) => {
    expect(agyModelLabel(id)).toBe(id)
  })

  it('leaves a name from the settings as it is', () => {
    expect(agyModelLabel('Gemini 4 Hydrogen (Low)')).toBe('Gemini 4 Hydrogen (Low)')
    expect(agyModelLabel('Gemini Hydrogen (Low)')).toBe('Gemini Hydrogen (Low)')
  })
})

describe('what can be the id of a model', () => {
  it.each(['gemini-4-hydrogen-low', 'opus', 'sonnet[1m]', 'us.anthropic.claude-opus-4-1-v1:0', 'arn:aws:bedrock:eu-west-1:1:profile/x', 'gpt-5.6-luna'])('%s can', (id) => {
    expect(isModelId(id)).toBe(true)
  })
  it.each(['', '--evil', '-m', 'a b', 'a;b', '$(x)', 'a"b', 'a%PATH%', 'x\ny', 'x'.repeat(201)])('%j cannot', (id) => {
    expect(isModelId(id)).toBe(false)
  })
})
