import { expect, it } from 'vitest'
import { reduceReviewProgress } from '../../src/progress/review.js'
import type { ReviewEntryOutcome, ReviewEvent } from '../../src/progress/events.js'

const batch = (index: number, ...outcomes: ReviewEntryOutcome[]): ReviewEvent => ({
  type: 'entries',
  index,
  entries: outcomes.map((outcome, i) => ({ key: `${index}-${i}`, msgid: 'x', outcome })),
})

it('counts what became of the entries of each batch', () => {
  const state = reduceReviewProgress([batch(1, 'approved', 'approved', 'repaired'), batch(2, 'flagged', 'unreviewed', 'approved')])
  expect(state.outcomes).toEqual({ approved: 3, repaired: 1, flagged: 1, unreviewed: 1 })
})

it('has a count of nothing before the first batch', () => {
  expect(reduceReviewProgress([]).outcomes).toEqual({ approved: 0, repaired: 0, flagged: 0, unreviewed: 0 })
})
