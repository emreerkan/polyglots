import { basename } from 'node:path'
import { liveRuns, runningRunCount } from '../../jobs/runs.js'
import { jobsDbFile } from '../../paths.js'
import { readOnly } from '../../storage/read-only.js'

// Why the glossary is not written while a run goes, for the two servers of the
// editor and for the commands that write it. A run takes its key for the verdicts from the glossary at its start,
// and the AI looks terms up in the glossary as it is at that moment
// (glossary_lookup in src/mcp/tools.ts). So what it decides after a save would
// be made with the new terms and kept under the old ones, and be given out
// again for a glossary that it was not made with.
//
// Each server finds out for itself whether a run goes, since the web interface
// knows its own runs before they are recorded. What is said is here, once. The
// sync and the import, of a terminal and of the terminal app, ask refuseDuringRun
// right before they write.

const KINDS: Record<string, string> = { review: 'A review', translate: 'A translation', fetch: 'A fetch' }

export const isGoing = (kind: string, title: string): string => `${KINDS[kind] ?? 'A run'} of ${title} is going`

/** The first run that is recorded and whose process is there. Nothing when there is none, or none that can be read. */
export function recordedRun(): string | undefined {
  const [run] = readOnly(jobsDbFile(), liveRuns, [])
  return run && isGoing(run.command, basename(run.file))
}

/** What a run works with and nobody may change meanwhile. */
export type InUse = 'glossary' | 'translation memory'

/** The words of the refusal, for a run that is named, or for one that cannot be. */
export const refusalDuringRun = (run = 'A run is going', what: InUse = 'glossary'): string =>
  `${run}, and it works with the ${what} as it was when it began. Wait for it to end, or stop it, and try again.`

/**
 * The refusal when nobody can tell whether a run goes. It is still one, since
 * a run may well go, but in words of its own: nobody can wait for the end of a
 * run that there may never have been, so it names the file that is in the way.
 */
export const refusalUnread = (what: InUse = 'glossary'): string =>
  `polyglots cannot tell whether a run is working with the ${what}, because its record of the runs cannot be read: ${jobsDbFile()}. Try again in a moment. If that does not help and nothing runs, delete that file: your statistics then begin anew, and what was reviewed is reviewed again.`

/** The refusal while any run of this installation goes, or may go. */
export function recordedRefusal(what: InUse = 'glossary'): string | undefined {
  const count = runningRunCount()
  if (count === 0) return undefined
  return count === 'unknown' ? refusalUnread(what) : refusalDuringRun(recordedRun(), what)
}

/** That refusal as an error. It is no failure: the same will do once the run has ended. */
export class GlossaryInUseError extends Error {
  override name = 'GlossaryInUseError'
}

export function refuseDuringRun(what: InUse = 'glossary'): void {
  const refusal = recordedRefusal(what)
  if (refusal !== undefined) throw new GlossaryInUseError(refusal)
}
