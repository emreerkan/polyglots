import type { RemovedEdit } from '../commands/glossary-sync.js'
import type { StaleGlossary } from '../glossary/freshness.js'
import { errorMessage, type TuiCommands } from './commands.js'
import { applyGlossaryNote, type GlossaryNote } from './glossary-notes.js'

/**
 * Whether a stale glossary may be synced without asking. Any doubt asks,
 * because asking costs one key press on home and a wrong sync costs a local
 * edit or a run's cache.
 *
 * - No `changedAt`: wp.org did not say the glossary changed, the copy is only
 *   old. Syncing would most likely rewrite the same rows and still move
 *   configHash, throwing the locale's cached verdicts away for nothing.
 * - A live run: configHash covers the glossary, so a sync under a running
 *   review or translate changes the key it is caching under part way through.
 *   'unknown' (jobs.db there but unreadable) counts as one.
 * - An edit at risk: the sync would remove a local edit, which only the person
 *   who made it can decide to give up.
 */
export function autoSyncDecision(stale: StaleGlossary, liveRuns: number | 'unknown', wouldRemove: RemovedEdit[]): 'sync' | 'ask' {
  if (stale.changedAt === undefined) return 'ask'
  if (liveRuns === 'unknown' || liveRuns > 0) return 'ask'
  if (wouldRemove.length > 0) return 'ask'
  return 'sync'
}

/**
 * One automatic attempt: answers the note to put on home, or undefined when
 * the answer is to ask, so the line stays stale and g still works.
 *
 * Decided twice. Once before the preview, on what is known without wp.org,
 * so a run going or an undated copy costs no download. Then again after it,
 * with the edits it names and a fresh run count, since a run can start while
 * the export downloads. The write uses that same preview, never a second
 * fetch, so what was checked is what is written.
 */
export async function autoSyncGlossaryNote(
  commands: Pick<TuiCommands, 'previewGlossarySync' | 'applyGlossarySync' | 'liveRunCount'>,
  stale: StaleGlossary,
  // Called once the download is about to start, and not when the first
  // decision already says ask: home shows the line as syncing from then, as
  // g does, since g on that locale does nothing until this ends.
  onStart: () => void = () => undefined,
): Promise<GlossaryNote | undefined> {
  if (autoSyncDecision(stale, commands.liveRunCount(), []) === 'ask') return undefined
  onStart()
  let preview
  try {
    preview = await commands.previewGlossarySync({ locale: stale.locale })
  } catch (err) {
    return { stale, state: 'failed', error: errorMessage(err) }
  }
  if (autoSyncDecision(stale, commands.liveRunCount(), preview.wouldRemove) === 'ask') return undefined
  return applyGlossaryNote(commands, stale, preview)
}
