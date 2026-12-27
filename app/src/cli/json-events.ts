import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { BatchItem } from '../commands/batch.js'
import type { DraftEngineInput } from '../draft/index.js'
import type { ReviewChoice } from '../types.js'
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
 * Once it has opened, a write that fails is dropped, and the first one is said
 * on stderr: it is called from inside the run's onProgress, where a throw fails
 * a run whose batches are fine over the loss of the view of them. The run log
 * and jobs.db still have the run.
 */
export function openJsonEvents(target: true | string, stdout: { write(s: string): unknown }, stderr?: { write(s: string): unknown }): JsonEvents {
  const line = (event: JsonEvent) => `${JSON.stringify({ t: Date.now(), ...event })}\n`
  if (target === true) return { write: (event) => void stdout.write(line(event)) }
  mkdirSync(dirname(target), { recursive: true })
  appendFileSync(target, '')
  let isBroken = false
  let isSaid = false
  return {
    write: (event) => {
      try {
        // A disk that fills up takes the start of a line, and this one would be
        // joined to it. An empty line, when nothing was taken, does no harm.
        appendFileSync(target, `${isBroken ? '\n' : ''}${line(event)}`)
        isBroken = false
      } catch (err) {
        isBroken = true
        if (isSaid) return
        isSaid = true
        try {
          stderr?.write(`Could not write to ${target}: ${err instanceof Error ? err.message : String(err)}. The run goes on.\n`)
        } catch {}
      }
    },
  }
}

/**
 * The agent a run asks, for whoever has to know how long one of its batches
 * can take. `rules` when it asks none, so there is no answer to wait for. A
 * translate that drafts names none: it waits for its draft engine too, which
 * has no such limit.
 */
export const reviewAgent = (provider: ReviewChoice, noAi: boolean): string => (noAi || provider === 'none' ? 'rules' : provider)
export const translateAgent = (engine: DraftEngineInput): string | undefined => (engine === 'none' ? 'rules' : undefined)

/** A run has its row in jobs.db. provider is what reviewAgent or translateAgent says. */
export const runEvent = (id: number, file: string, provider?: string): JsonEvent => ({
  type: 'run',
  id,
  file,
  ...(provider === undefined ? {} : { provider }),
})

/**
 * The painter messages are built with while events are written: no colour, and
 * no glyph for the state, which the event's type already says. What is left
 * of warnLine or hintLine, trimmed, is the sentence alone.
 */
export const messagePainter: Painter = {
  ...plainPainter,
  glyphs: { ...plainPainter.glyphs, ok: '', fail: '', warn: '', next: '' },
}

/**
 * The same output, with every event naming the item it belongs to. For a
 * command given several files: runs overlap, or follow each other, and a
 * reader should not have to work out from the order whose batch closed. Under
 * `item`, the key the batch layer's own events use, and not `file`, which some
 * run events already have for the file they wrote.
 */
export function eventsOfItem(events: JsonEvents, item: BatchItem): JsonEvents {
  return { write: (event) => events.write({ ...event, item }) }
}

/** The events in the shape of a progress reporter, so a run is handed either. */
export function eventReporter(events: JsonEvents): ((event: JsonEvent) => void) & { finish(): void } {
  return Object.assign((event: JsonEvent) => events.write(event), { finish: () => {} })
}
