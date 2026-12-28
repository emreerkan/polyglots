import { describe, expect, it } from 'vitest'
import { keyHint } from '../../src/serve/api-key.js'

// All that is ever shown of a key. It is there to tell one key from another,
// and must be of no use for anything else.
describe('the hint of a key', () => {
  it('is its beginning and its end', () => {
    expect(keyHint('OPENAI_API_KEY', 'sk-proj-0123456789abcdefa1b2')).toBe('sk-\u2026a1b2')
  })

  // Its end is the same for every free plan, and would only say how much is known.
  it('is the beginning alone for DeepL', () => {
    expect(keyHint('DEEPL_API_KEY', '12345678-90ab-cdef-1234-567890abcdef:fx')).toBe('123\u2026')
  })

  it.each(['', 'sk-short', 'k'.repeat(19)])('is none for one under twenty characters, of which it would be a good part: %j', (key) => {
    expect(keyHint('OPENAI_API_KEY', key)).toBeUndefined()
    expect(keyHint('DEEPL_API_KEY', key)).toBeUndefined()
  })

  it('is there from twenty on, and counts no space around it', () => {
    expect(keyHint('OPENAI_API_KEY', `abc${'x'.repeat(13)}wxyz`)).toBe('abc\u2026wxyz')
    expect(keyHint('OPENAI_API_KEY', `  ${'k'.repeat(19)}\n`)).toBeUndefined()
  })

  // From the environment, which nobody has checked.
  it('is none for what is no key', () => {
    expect(keyHint('OPENAI_API_KEY', 'a sentence that somebody has put there')).toBeUndefined()
    expect(keyHint('OPENAI_API_KEY', `sk-\u0007${'x'.repeat(30)}`)).toBeUndefined()
  })
})
