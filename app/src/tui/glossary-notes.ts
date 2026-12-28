import { removedEditLine, syncedLine, type GlossaryPreview } from '../commands/glossary-sync.js'
import { GlossaryInUseError } from '../glossary/editor/during-run.js'
import type { StaleGlossary } from '../glossary/freshness.js'
import { errorMessage, type TuiCommands } from './commands.js'

/**
 * One stale glossary as home shows it, from the check's answer through a sync
 * started from home. Held by the app rather than by home, so the lines outlive
 * a visit to another screen and an automatic sync can drive the same state.
 */
export interface GlossaryNote {
  stale: StaleGlossary
  state: 'stale' | 'syncing' | 'done' | 'failed'
  // What a finished sync said: the synced line, each removed edit, the cache.
  lines?: string[]
  // Why it failed, or, on a note that is stale still, why it was not synced yet.
  error?: string
}

/**
 * Syncs one stale glossary and answers with the note that says how it went.
 * Never rejects: a failure is a note, shown beside the line, and the note is
 * not retried by itself, because a sync that failed on wp.org's side would
 * otherwise hammer it from a screen nobody is watching.
 *
 * A preview first, then the write, rather than syncGlossary's single step:
 * the preview names the edits the write is about to remove, which is what an
 * automatic sync needs to decide whether it may go ahead without asking.
 */
export async function syncGlossaryNote(commands: Pick<TuiCommands, 'previewGlossarySync' | 'applyGlossarySync'>, stale: StaleGlossary): Promise<GlossaryNote> {
  try {
    return applyGlossaryNote(commands, stale, await commands.previewGlossarySync({ locale: stale.locale }))
  } catch (err) {
    return { stale, state: 'failed', error: errorMessage(err) }
  }
}

/**
 * Writes a preview already taken and answers with the note that says so. The
 * automatic sync's second half: it has looked at the preview to decide, and a
 * second fetch to write would be a second answer from wp.org, which could
 * remove an edit the first one did not name. Never rejects, as above.
 */
export function applyGlossaryNote(commands: Pick<TuiCommands, 'applyGlossarySync'>, stale: StaleGlossary, preview: GlossaryPreview): GlossaryNote {
  try {
    const result = commands.applyGlossarySync(preview)
    return {
      stale,
      state: 'done',
      lines: [
        syncedLine(result, stale.locale),
        ...result.removed.map(removedEditLine),
        // configHash covers the whole glossary (src/jobs/hash.ts), so every
        // cached verdict for the locale is a miss after a sync that changed
        // it. Said here so that a slower, costlier next run is not a surprise.
        `next review and translate runs redo the cache for ${stale.locale}`,
      ],
    }
  } catch (err) {
    // Stale and not failed, since g is of use again once the run has ended.
    return { stale, state: err instanceof GlossaryInUseError ? 'stale' : 'failed', error: errorMessage(err) }
  }
}
