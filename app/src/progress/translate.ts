import { fuzzyTotal } from '../commands/translate-counts.js'
import { isAsked, type BatchPhase, type TranslateEvent, type TranslateSummary } from './events.js'
import { estimateRemainingMs } from './time.js'

export interface ProgressState {
  started: boolean
  file?: string
  total: number
  pending: number
  fromTm: number
  translated: number
  fuzzy: number
  skipped: number
  done: number
  batch?: { index: number; of: number }
  // Which of the batch's two long calls is running, and since when. The bar
  // cannot move inside a batch, so this is what the clock hangs off.
  phase?: { name: BatchPhase; since: number }
  // The bar counts entries, but time is spent in batches, so the estimate is
  // built from those.
  batchDurations: number[]
  batchesDone: number
  // A batch has started and not yet finished. `phase` is not a substitute: it
  // is set by the event between the batch's two long calls, so it is undefined
  // for the whole first call of every batch.
  inFlight: boolean
  // When it opened, by its event's own stamp, as in the review's state.
  openedAt?: number
  // The lookups of the agent in it, as in the review's state.
  lookups?: number
  remainingMs?: number
  /**
   * What the operator has asked for and the run has not reached yet.
   *
   * See the review reducer, which carries the same field for the same reason:
   * a keypress is acted on at the next batch boundary, and the minutes in
   * between used to look exactly like a run that had ignored it. This screen
   * had it worse, since it emitted paused and resumed from the day it had a
   * pause key and the switch below has never had a case for either.
   */
  intent?: 'pause' | 'stop'
  paused: boolean
  warnings: string[]
  summary?: TranslateSummary
}

export function reduceProgress(events: TranslateEvent[]): ProgressState {
  const state: ProgressState = {
    started: false,
    total: 0,
    pending: 0,
    fromTm: 0,
    translated: 0,
    fuzzy: 0,
    skipped: 0,
    done: 0,
    batchDurations: [],
    batchesDone: 0,
    inFlight: false,
    paused: false,
    warnings: [],
  }

  // Only set while a batch is open, so one duration is recorded per batch and an
  // event with no timestamp records none rather than NaN.
  let openedAt: number | undefined
  let batchSize = 0

  const close = (at: unknown) => {
    state.batchesDone += 1
    if (typeof openedAt === 'number' && typeof at === 'number') state.batchDurations.push(at - openedAt)
    openedAt = undefined
    state.phase = undefined
    state.lookups = undefined
    state.inFlight = false
  }

  // The batch this run is in has stopped itself.
  let isLeaving = false

  for (const e of events) {
    switch (e.type) {
      case 'start':
        state.started = true
        state.file = e.file
        state.total = e.total
        state.pending = e.pending
        break
      case 'tm-hit':
        state.fromTm += e.count
        break
      case 'batch-start':
        state.batch = { index: e.index, of: e.of }
        state.phase = undefined
        state.inFlight = true
        openedAt = typeof e.at === 'number' ? e.at : undefined
        batchSize = e.size
        break
      case 'batch-phase':
        state.phase = { name: e.phase, since: e.at }
        break
      case 'activity':
        if (state.inFlight && e.index === state.batch?.index) state.lookups = e.lookups
        break
      case 'batch-done':
        state.translated += e.translated
        state.fuzzy += e.fuzzy
        close(e.at)
        break
      // A skipped batch still cost whatever it spent failing, so it is timed like
      // any other.
      case 'batch-skipped':
        state.skipped += e.size
        state.warnings.push(`Batch ${e.index} skipped (${e.size} entries): ${e.reason}`)
        close(e.at)
        break
      case 'warning':
        state.warnings.push(e.message)
        break
      case 'saved':
        break
      // Only the intent. The run acts on it at the next batch boundary, and
      // the batch in flight goes on costing what it costs until then.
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
  state.remainingMs = estimateRemainingMs(
    state.batchDurations,
    (state.batch?.of ?? 0) - state.batchesDone,
    batchSize,
  )

  // Parked is the intent having arrived, which it has not while the batch it
  // waits for is still open. A stop never reads as parked: that run is leaving.
  state.paused = state.intent === 'pause' && !state.inFlight
  if (state.intent || isLeaving) state.remainingMs = undefined

  if (state.summary) {
    state.phase = undefined
    state.remainingMs = undefined
    state.fromTm = state.summary.fromTm
    state.translated = state.summary.translated
    state.fuzzy = fuzzyTotal(state.summary)
    state.skipped = state.summary.skipped
  }
  state.done = state.fromTm + state.translated + state.skipped
  if (state.inFlight && openedAt !== undefined) state.openedAt = openedAt
  return state
}

export function formatSummary(summary: TranslateSummary): string {
  // A memory-only run drafts nothing, so its line is about what the memory
  // filled and what it could not, rather than three zeros.
  if (summary.untranslated !== undefined) {
    return `Done. ${summary.fromTm} from TM, ${summary.untranslated} left untranslated (no memory match).`
  }
  return `Done. ${summary.translated} translated, ${fuzzyTotal(summary)} fuzzy, ${summary.fromTm} from TM, ${summary.skipped} skipped.${
    summary.draftsFromTm === undefined ? '' : ` ${summary.draftsFromTm} drafts came from the memory and were reviewed.`
  }`
}
