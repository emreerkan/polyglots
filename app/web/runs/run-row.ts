import type { RunInfo } from '../../src/serve/api-types.js'

/** A run as a row of a Table, which wants an `id`: a run of a terminal has none of its own. */
export interface RunRow {
  id: string
  run: RunInfo
  /** The screen of the run. A run of a terminal can only be followed there, and has none. */
  href?: string
}

export const runRow = (run: RunInfo): RunRow =>
  'elsewhere' in run ? { id: `elsewhere-${run.runId}`, run } : { id: run.id, run, href: `/${run.kind}/${encodeURIComponent(run.id)}` }
