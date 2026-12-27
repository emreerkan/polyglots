import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { plainPainter, type Painter } from '../ui/paint.js'

/** One event of a run, or one the command line adds; anything JSON can hold. */
export type JsonEvent = { type: string } & Record<string, unknown>

export interface JsonEvents {
  write(event: JsonEvent): void
}

/**
 * What --json-events writes to: one JSON object per line, stamped with the
 * time it was written, on stdout (`true`) or at the end of a file.
 *
 * Appended synchronously, one call per event, rather than through a stream:
 * whoever follows the file must find the last events there however the process
 * ended, and a stream still holding `done` when a signal lands would leave a
 * finished run looking like a lost one. A run is a few events per batch, so
 * the cost is nothing beside the batch.
 *
 * A file that cannot be written throws here, before anything is paid for.
 * Once it has opened, a write that fails is dropped: it is called from inside
 * the run's onProgress, where a throw fails a run whose batches are fine over
 * the loss of the view of them. The run log and jobs.db still have the run.
 */
export function openJsonEvents(target: true | string, stdout: { write(s: string): unknown }): JsonEvents {
  const line = (event: JsonEvent) => `${JSON.stringify({ t: Date.now(), ...event })}\n`
  if (target === true) return { write: (event) => void stdout.write(line(event)) }
  mkdirSync(dirname(target), { recursive: true })
  appendFileSync(target, '')
  return {
    write: (event) => {
      try {
        appendFileSync(target, line(event))
      } catch {}
    },
  }
}

/**
 * The painter messages are built with while events are written: no colour, and
 * no glyph for the state, which the event's type already says. What is left
 * of warnLine or hintLine, trimmed, is the sentence alone.
 */
export const messagePainter: Painter = {
  ...plainPainter,
  glyphs: { ...plainPainter.glyphs, ok: '', fail: '', warn: '', next: '' },
}

/** The events in the shape of a progress reporter, so a run is handed either. */
export function eventReporter(events: JsonEvents): ((event: JsonEvent) => void) & { finish(): void } {
  return Object.assign((event: JsonEvent) => events.write(event), { finish: () => {} })
}
