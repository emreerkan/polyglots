import { isAsked, MAX_FAILED_BATCHES, type ReviewEntryOutcome, type ReviewEvent, type ReviewSummary } from './events.js'
import { estimateRemainingMs } from './time.js'

export interface ReviewProgressState {
  started: boolean
  file?: string
  total: number
  reviewable: number
  ruleFlagged: number
  suspects: number
  // Settled from the memory without a model. Shown beside the rule counts so a
  // run that sends fewer batches than its size suggests says why.
  memoryApproved: number
  memoryNotTrusted: boolean
  memoryRepaired: number
  /**
   * The problems among the entries that are decided so far, each once, so it is
   * never more than the summary has and the same as soon as all are decided.
   * What the rules condemned is not in it before its batch is done, which counts
   * it: `ruleFlagged` has those from the start.
   */
  problems: number
  unreviewed: number
  /**
   * What became of the entries in the batches so far, from the `entries`
   * events.
   *
   * It is whole only for whoever keeps every event, as the web interface does.
   * The terminal screens let old `entries` events go, and do not show it.
   * Entries settled without a batch, by the memory, an earlier run or
   * --no-ai, are not in it.
   */
  outcomes: Record<ReviewEntryOutcome, number>
  batchesDone: number
  batchesTotal: number
  // Work a previous run did, inherited from the job store before this one
  // started. Counted apart from `batchesDone` so the reducer never has to
  // pretend a batch ran that did not.
  skippedBatches: number
  cachedEntries: number
  // A batch has started and not yet finished. The bar cannot move while that is
  // true, so it is what the elapsed clock hangs off.
  inFlight: boolean
  // When the batch in flight opened, from its event's own stamp, so the clock
  // reads the same however late the screen showing it was opened.
  openedAt?: number
  // How often the agent has looked something up in it. Absent before the first
  // time, and with an agent that does not say.
  lookups?: number
  batchIndex: number
  batchDurations: number[]
  remainingMs?: number
  /**
   * What the operator has asked for and the run has not reached yet.
   *
   * Separate from `paused` because the two answer different questions. This is
   * the keypress, acknowledged the instant it lands; `paused` is the run
   * actually parked, which cannot be true until the batch in flight has
   * finished and saved. Collapsing them told somebody who pressed p that the
   * run was parked while it was still spending metered calls, and pressing q
   * said nothing whatsoever for minutes.
   */
  intent?: 'pause' | 'stop'
  paused: boolean
  failures: string[]
  written: string[]
  // Set when the output file from a previous run still carried a marker from
  // before resume moved to the job store. Reviewing from the top either way,
  // but the person waiting on this deserves to know that's what's happening.
  markerIgnored?: string
  summary?: ReviewSummary
}

export function reduceReviewProgress(events: ReviewEvent[]): ReviewProgressState {
  const state: ReviewProgressState = {
    started: false,
    total: 0,
    reviewable: 0,
    ruleFlagged: 0,
    suspects: 0,
    memoryApproved: 0,
    memoryNotTrusted: false,
    memoryRepaired: 0,
    problems: 0,
    unreviewed: 0,
    outcomes: { approved: 0, flagged: 0, repaired: 0, unreviewed: 0 },
    batchesDone: 0,
    batchesTotal: 0,
    skippedBatches: 0,
    cachedEntries: 0,
    inFlight: false,
    batchIndex: 0,
    batchDurations: [],
    paused: false,
    failures: [],
    written: [],
  }

  // Only set while a batch is open, so a duration is recorded exactly once and a
  // fixture without timestamps records none rather than NaN.
  let openedAt: number | undefined
  // Feeds the default-pace guess that stands in until a batch has been timed.
  let batchSize = 0

  const close = (at: unknown) => {
    state.lookups = undefined
    if (typeof openedAt === 'number' && typeof at === 'number') state.batchDurations.push(at - openedAt)
    openedAt = undefined
  }

  // The entries of the batches that failed last, one after the other. They are
  // problems in the summary, unless the review gives up on them and takes them
  // back, so they count when the next batch works or when there will be none.
  let failedInRow = 0
  let failedEntries = 0

  // The batch this run is in has stopped itself.
  let isLeaving = false

  for (const e of events) {
    switch (e.type) {
      case 'start':
        state.started = true
        state.file = e.file
        state.total = e.total
        state.reviewable = e.reviewable
        break
      case 'cached':
        state.skippedBatches = e.batches
        state.cachedEntries = e.entries
        state.problems += e.problems ?? 0
        break
      case 'rules-done':
        state.ruleFlagged = e.flagged
        state.suspects = e.suspects
        state.memoryApproved = e.memoryApproved ?? 0
        state.memoryNotTrusted = e.memoryNotTrusted === true
        state.memoryRepaired = e.memoryRepaired ?? 0
        state.problems += e.settled ?? state.memoryRepaired
        break
      case 'entries':
        for (const { outcome } of e.entries) state.outcomes[outcome] += 1
        break
      case 'batch-start':
        state.batchesTotal = e.of
        state.batchIndex = e.index
        batchSize = e.size
        state.inFlight = true
        openedAt = typeof e.at === 'number' ? e.at : undefined
        break
      case 'activity':
        if (state.inFlight && e.index === state.batchIndex) state.lookups = e.lookups
        break
      case 'batch-done':
        state.batchesDone += 1
        state.problems += e.problems + failedEntries
        failedInRow = 0
        failedEntries = 0
        state.inFlight = false
        close(e.at)
        break
      case 'batch-failed':
        state.batchesDone += 1
        state.inFlight = false
        close(e.at)
        state.unreviewed += e.size
        failedInRow += 1
        failedEntries += e.size
        state.failures.push(`Batch ${e.index} failed (${e.size} entries): ${e.reason}`)
        break
      case 'written':
        state.written.push(e.file)
        break
      case 'marker-ignored':
        state.markerIgnored = e.file
        break
      // Only the intent is recorded here. The clock stops when the batch it is
      // waiting for closes, because until then the batch really is running and
      // a stopped clock would understate what it cost.
      case 'paused':
        state.intent = 'pause'
        break
      // A batch that stops itself, since the agent refused, is nobody's intent,
      // nor is a run that gives up.
      // A stop the person asked for before that stands, and a pause does not:
      // the run is leaving.
      case 'stopping':
        if (isAsked(e)) state.intent = 'stop'
        else {
          isLeaving = true
          if (state.intent === 'pause') state.intent = undefined
        }
        break
      case 'resumed':
        state.intent = undefined
        break
      case 'done':
        state.summary = e.summary
        break
    }
  }

  // None comes after a stop either, once the batch it waited for is closed.
  const isLast = state.batchesDone === state.batchesTotal || ((state.intent === 'stop' || isLeaving) && !state.inFlight)
  if (isLast && failedInRow < MAX_FAILED_BATCHES) state.problems += failedEntries

  state.remainingMs = estimateRemainingMs(state.batchDurations, state.batchesTotal - state.batchesDone, batchSize)

  // Parked is the intent having arrived, which it has not while the batch it
  // waits for is still open. A stop never reads as parked: that run is leaving.
  state.paused = state.intent === 'pause' && !state.inFlight

  // An estimate of the hour still to run is noise once the answer is that it
  // is not going to run it.
  if (state.intent || isLeaving) state.remainingMs = undefined

  if (state.summary) {
    state.inFlight = false
    state.remainingMs = undefined
    state.problems = state.summary.problems
    state.unreviewed = state.summary.unreviewed
  }
  if (state.inFlight && openedAt !== undefined) state.openedAt = openedAt
  return state
}

/**
 * Where the bar sits, counting the work a previous run already did.
 *
 * Inherited batches are added to both ends rather than left out, so a resumed
 * run opens part way along a bar the same length a first run would have had.
 * Counting from zero out of what is left is accurate and reads as a restart,
 * which is the whole complaint this answers.
 */
export function barDone(state: ReviewProgressState): number {
  return state.skippedBatches + state.batchesDone
}

export function barTotal(state: ReviewProgressState): number {
  return state.skippedBatches + state.batchesTotal
}
