import { describe, expect, it } from 'vitest'
import type { ReviewEvent, TranslateEvent } from '../../src/progress/events.js'
import { reduceReviewProgress } from '../../src/progress/review.js'
import { reduceProgress } from '../../src/progress/translate.js'

// A batch stops itself when the agent refuses. The person has asked for
// nothing then, and no screen may say that they did.
const START = [
  { type: 'start', file: 'a.po', total: 100, reviewable: 100, pending: 100 },
  { type: 'batch-start', index: 1, of: 4, size: 25, at: 0 },
  { type: 'batch-done', index: 1, problems: 0, translated: 25, fuzzy: 0, at: 60_000 },
  { type: 'batch-start', index: 2, of: 4, size: 25, at: 60_000 },
]
const refused = { type: 'stopping', at: 61_000, cause: 'refused' }

describe.each([
  ['review', (events: object[]) => reduceReviewProgress(events as ReviewEvent[])],
  ['translate', (events: object[]) => reduceProgress(events as TranslateEvent[])],
])('a %s whose batch stops itself', (_, reduce) => {
  it('was not stopped by the person, and has no time left to tell', () => {
    expect(reduce(START).remainingMs).toBeGreaterThan(0)
    const state = reduce([...START, refused])
    expect(state.intent).toBeUndefined()
    expect(state.remainingMs).toBeUndefined()
  })

  it('is no wish of the person when it gave up after failed batches', () => {
    const gaveUp = { type: 'stopping', at: 61_000, cause: 'failed', message: '3 batches failed in a row: no.' }
    expect(reduce([...START, gaveUp]).intent).toBeUndefined()
    expect(reduce([...START, { type: 'paused', at: 60_500 }, gaveUp])).toMatchObject({ intent: undefined, remainingMs: undefined })
  })

  it('keeps the stop that the person asked for before', () => {
    expect(reduce([...START, { type: 'stopping', at: 60_500 }, refused]).intent).toBe('stop')
    expect(reduce([...START, { type: 'stopping', at: 60_500, cause: 'asked' }]).intent).toBe('stop')
  })
})
