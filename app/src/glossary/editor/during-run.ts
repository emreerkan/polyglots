import { basename } from 'node:path'
import { liveRuns, runningRunCount } from '../../jobs/runs.js'
import { jobsDbFile } from '../../paths.js'
import { readOnly } from '../../storage/read-only.js'

// Why the glossary is not written while a run goes, for the two servers of the
// editor. A run takes its key for the verdicts from the glossary at its start,
// and the AI looks terms up in the glossary as it is at that moment
// (glossary_lookup in src/mcp/tools.ts). So what it decides after a save would
// be made with the new terms and kept under the old ones, and be given out
// again for a glossary that it was not made with.
//
// Each server finds out for itself whether a run goes, since the web interface
// knows its own runs before they are recorded. What is said is here, once.

const KINDS: Record<string, string> = { review: 'A review', translate: 'A translation', fetch: 'A fetch' }

export const isGoing = (kind: string, title: string): string => `${KINDS[kind] ?? 'A run'} of ${title} is going`

/** The first run that is recorded and whose process is there. Nothing when there is none, or none that can be read. */
export function recordedRun(): string | undefined {
  const [run] = readOnly(jobsDbFile(), liveRuns, [])
  return run && isGoing(run.command, basename(run.file))
}

/** The words of the refusal, for a run that is named, or for one that cannot be. */
export const refusalDuringRun = (run = 'A run is going'): string =>
  `${run}, and it works with the glossary as it was when it began. Wait for it to end, or stop it, and try again.`

/** Those words while any run of this installation goes. A record that cannot be read counts as one, as it does for runningRunCount. */
export const recordedRefusal = (): string | undefined => (runningRunCount() === 0 ? undefined : refusalDuringRun(recordedRun()))
