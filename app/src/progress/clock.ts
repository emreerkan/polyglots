import { isAsked } from './events.js'

// How long a run has worked, from the times that its own events carry. A page
// that counted by itself would begin at zero with each reload, and would go on
// while the run is paused.

/** What is read of an event: of a run over one file, or over several, where each names its `item`. */
export interface TimedEvent {
  type: string
  /** When it was written. `at`, where it is there, is when it happened. */
  t?: number
  at?: unknown
  item?: unknown
  cause?: unknown
}

export interface RunClock {
  startedAt: number
  /** The pauses that are over, together. */
  pausedMs: number
  /** Since when it stands still, while it does. */
  stoppedAt?: number
}

const CLOSES = new Set(['batch-done', 'batch-failed', 'batch-skipped', 'item-end'])

/**
 * A pause begins when the last open batch has ended, and not when it was asked
 * for: until then the work goes on and is paid for, as the reducers have it
 * too. With files side by side that is the last batch of any of them.
 */
export function clockOf(events: ReadonlyArray<TimedEvent>, startedAt: number): RunClock {
  const open = new Set<unknown>()
  let isHeld = false
  let pausedMs = 0
  let stoppedAt: number | undefined

  for (const e of events) {
    const at = typeof e.at === 'number' ? e.at : e.t
    const file = (e.item as { file?: unknown } | undefined)?.file
    if (e.type === 'batch-start') open.add(file)
    else if (CLOSES.has(e.type)) open.delete(file)
    else if (e.type === 'paused') isHeld = true
    // Either word ends a pause. A run that leaves writes its result first. One
    // file that gives up says so with the same word, and holds nothing.
    else if (e.type === 'resumed' || (e.type === 'stopping' && (file === undefined || isAsked(e)))) isHeld = false
    if (at === undefined) continue
    const isStill = isHeld && open.size === 0
    if (isStill && stoppedAt === undefined) stoppedAt = at
    if (!isStill && stoppedAt !== undefined) {
      pausedMs += Math.max(0, at - stoppedAt)
      stoppedAt = undefined
    }
  }
  return { startedAt, pausedMs, ...(stoppedAt === undefined ? {} : { stoppedAt }) }
}

export const elapsedMs = ({ startedAt, pausedMs, stoppedAt }: RunClock, now: number): number => Math.max(0, (stoppedAt ?? now) - startedAt - pausedMs)
