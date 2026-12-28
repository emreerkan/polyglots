// How many recent batches the estimate looks at. Long enough to smooth a single
// slow call, short enough to follow a real change in throughput.
const ETA_WINDOW = 5

// Below this the estimate is noise: the wait is over before anyone has read it.
const MIN_ESTIMATE_MS = 10_000

// What a batch costs before this run has timed one of its own. A batch is a
// single call of the agent over its entries, so it scales with batch size.
// Half a second an entry is what batches of 100 were measured at: 0.4 to 0.5
// with claude, 0.3 with the fast Antigravity model. It was four seconds, from
// the days of batches of 25 and before the memory took the easy entries away,
// and that made the first guess of a run eight times too long. A slow model
// is under-guessed by this instead, for the length of one batch.
// Only ever a placeholder: the first batch to land replaces it.
const PRIOR_MS_PER_ENTRY = 500

// Median rather than mean: one batch that stalls near the timeout would otherwise
// dominate the estimate for the rest of the run.
export function estimateRemainingMs(durations: number[], remaining: number, batchSize = 0): number | undefined {
  if (remaining <= 0) return undefined
  const recent = [...durations.slice(-ETA_WINDOW)].sort((a, b) => a - b)
  const typical = recent.length > 0 ? recent[Math.floor(recent.length / 2)]! : batchSize * PRIOR_MS_PER_ENTRY
  if (typical <= 0) return undefined
  const estimate = typical * remaining
  return estimate < MIN_ESTIMATE_MS ? undefined : estimate
}

export function formatDuration(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export function formatFinishTime(ms: number, now: number = Date.now()): string {
  return new Date(now + ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
