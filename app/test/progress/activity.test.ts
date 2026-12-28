import { describe, expect, it } from 'vitest'
import type { ReviewEvent, TranslateEvent } from '../../src/progress/events.js'
import { reduceFetch, type FetchEvent } from '../../src/progress/fetch.js'
import { reduceReviewProgress } from '../../src/progress/review.js'
import { reduceProgress } from '../../src/progress/translate.js'

// The lookups of the agent in the batch in progress: a sign of life in the
// minutes in which nothing else moves.
const batch = (index: number) => ({ type: 'batch-start', index, of: 3, size: 100, at: index * 1000 })
const activity = (index: number, lookups: number) => ({ type: 'activity', index, lookups, at: index * 1000 + 500 })
const DONE = { review: { type: 'batch-done', index: 1, problems: 0, at: 1900 }, translate: { type: 'batch-done', index: 1, translated: 100, fuzzy: 0, at: 1900 } }

describe.each([
  ['review', (events: object[]) => reduceReviewProgress(events as ReviewEvent[]).lookups],
  ['translate', (events: object[]) => reduceProgress(events as TranslateEvent[]).lookups],
] as const)('the lookups of a %s', (kind, lookups) => {
  it('are the last count of the batch in progress', () => {
    expect(lookups([batch(1)])).toBeUndefined()
    expect(lookups([batch(1), activity(1, 4), activity(1, 12)])).toBe(12)
  })
  it('go with their batch', () => {
    expect(lookups([batch(1), activity(1, 4), DONE[kind]])).toBeUndefined()
    expect(lookups([batch(1), activity(1, 4), DONE[kind], batch(2)])).toBeUndefined()
    expect(lookups([batch(1), activity(1, 4), DONE[kind], batch(2), activity(2, 1)])).toBe(1)
  })
  // One that came late, written by a batch that was given up meanwhile.
  it('are not those of another batch', () => {
    expect(lookups([batch(1), DONE[kind], batch(2), activity(1, 9)])).toBeUndefined()
  })
})

it('are apart for each project of a fetch', () => {
  const [a, b] = ['a', 'b'].map((input) => ({ input, file: `/f/${input}.po` }))
  const ready = (input: string) => ({ type: 'check', input, state: 'checked', results: [{ input, state: 'ready', type: 'wp-themes', slug: input, count: 9 }] })
  const events = [
    { type: 'projects', get: 'waiting', locale: 'tr', parallel: 2, inputs: ['a', 'b'] }, ready('a'), ready('b'),
    { type: 'item-start', item: a, t: 1 }, { type: 'item-start', item: b, t: 1 },
    { ...batch(1), item: a }, { ...batch(1), item: b }, { ...activity(1, 3), item: a }, { ...activity(1, 7), item: b },
  ]
  expect(reduceFetch(events as FetchEvent[], { now: 5 }).projects.map(({ review }) => review?.lookups)).toEqual([3, 7])
})
