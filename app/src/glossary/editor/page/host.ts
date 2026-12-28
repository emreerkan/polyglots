import type { EffectiveRow, GlossaryRow } from '../../types.js'
import type { EditorModel } from '../model.js'
import type { EditorSettings } from '../settings.js'

/**
 * What the editor is opened on. `rows` are effective rows in polyglots mode
 * (db) and plain rows for a CSV; `stamp` is the freshness token a db save
 * hands back, so a page loaded before a sync cannot overwrite it.
 * `stamp` is also sent for a CSV, as the file the page loaded, so a save over
 * a newer copy of the file is refused the same way.
 * `localEdits` is how many local edits the store holds for the locale, sent
 * by the local server in db mode: a local delete of a wp.org row is one of
 * them but leaves no row behind, so the page cannot count them from `rows`.
 */
export interface LoadedGlossary {
  mode: 'db' | 'csv'
  locale: string
  headerLocale?: string
  notice?: string
  file?: string
  rows: Array<EffectiveRow | GlossaryRow>
  stamp?: string
  localEdits?: number
  /**
   * A table restored as it stood, edits and as-opened values included. The page
   * uses it instead of building one from `rows`, which would treat everything
   * edited so far as the original. `rows` is still sent for hosts that read it.
   */
  model?: EditorModel
}

/**
 * `stale`: the glossary is not the one on the page any more, and has to be
 * loaded again. `busy`: something else is at work on it, and the same request
 * will do once that has ended, so the page offers to send it again.
 * `too-large`: no part of it was read, and the way on is without these changes.
 */
export type SaveResult = { ok: true; stamp?: string } | { ok: false; reason: 'stale' | 'busy' | 'too-large' | 'problems' | 'error'; message: string }

/**
 * Everything the page needs from where it runs. The local server and the
 * website differ only here: one loads and saves over fetch, the other reads
 * dropped files and downloads an export. Optional members are features a host
 * may not have; the page shows the matching control only when it is present.
 */
export interface EditorHost {
  load(): Promise<LoadedGlossary>
  save(m: EditorModel, stamp?: string): Promise<SaveResult>
  discard?(stamp: string): Promise<SaveResult>
  saveLabel: 'Save' | 'Export'
  openFile?(): Promise<LoadedGlossary | undefined>
  /** Hands the person a file that the page has made. Without it no export is offered; a host whose Save is an export needs none. */
  download?(name: string, text: string): void
  // Returns a warning when the work could not be kept, which the page shows.
  persist?(m: EditorModel): string | void
  // Tells a server that stops when idle that the page is still open. Editing
  // makes no requests, so without it a long edit outlives the server.
  ping?(): void
  close?(): void
  /**
   * Where the editor's settings are kept. The page reads what load returns
   * through readSettings, so a host hands back whatever it stored. save
   * returns a warning when they could not be kept, which the page shows.
   * Without it the page still offers the settings, for this visit only.
   */
  settings?: {
    load(): Promise<unknown>
    save(s: EditorSettings): Promise<string | void>
  }
}
