import type { EffectiveRow, GlossaryDiff, GlossaryRow } from '../../types.js'
import { addRow, createModel, diffOf, FIELDS, setCell, type EditorModel } from '../model.js'
import type { EditorHost, LoadedGlossary, SaveResult } from './host.js'
import { importedFrom, pickCsv, type PickFile } from './local-host.js'

// The host for the editor as a part of the web interface, where it stands in a
// frame (web/embed/glossary/). It differs from that of `polyglots glossary
// edit` in what is around it:
//
//   - It asks with the session of the page, by the client that it is given, and
//     goes by the status of a refusal (src/serve/api/glossary.ts has the list).
//   - Other work of the same server can be at the glossary: a fetch, a file.
//     Then the save is to be sent again, and nothing is to be loaded again.
//   - The person leaves by a letter or a link of the page, and the frame is
//     gone at once. A browser asks "leave without saving?" for a window and
//     not for that. So the changes are kept, and are there on the way back.
//   - The server does not end while the page is open, so there is no ping, and
//     nothing here closes it.

/** What it needs of the page's client, web/lib/api.ts. A refusal is an Error with the status, and words that can be shown. */
export interface SessionApi {
  get<T>(path: string): Promise<T>
  post<T>(path: string, body?: unknown): Promise<T>
  put<T>(path: string, body?: unknown): Promise<T>
}

export interface SessionHostOptions {
  api: SessionApi
  /** sessionStorage, which a window has for itself: two that edit do not take each other's changes. Undefined where the browser has none. */
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined
  pick?: PickFile
}

const KEPT = 'polyglots-glossary-changes:'
const NOT_KEPT = 'This browser does not keep your changes. Save them before you go to another screen.'

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const statusOf = (err: unknown): unknown => (err as { status?: unknown } | null)?.status

async function sent(request: Promise<{ stamp: string }>): Promise<SaveResult> {
  try {
    const { stamp } = await request
    return { ok: true, stamp }
  } catch (err) {
    const message = messageOf(err)
    switch (statusOf(err)) {
      case 409:
      case 503:
        return { ok: false, reason: 'busy', message: `${message} Your changes stay on this page.` }
      case 412:
        return { ok: false, reason: 'stale', message }
      case 413:
        return { ok: false, reason: 'error', message: 'These are too many changes for one save. Save a part of them first, then the rest.' }
      default:
        return { ok: false, reason: 'error', message }
    }
  }
}

const isRow = (row: unknown): row is GlossaryRow => typeof row === 'object' && row !== null && FIELDS.every((field) => typeof (row as Record<string, unknown>)[field] === 'string')

function readKept(text: string | null): GlossaryDiff | undefined {
  if (text === null) return undefined
  try {
    const { added, changed, deleted } = JSON.parse(text) as GlossaryDiff
    const rows: unknown[] = [...added, ...deleted, ...changed.flatMap(({ from, to }) => [from, to])]
    return rows.every(isRow) ? { added, changed, deleted } : undefined
  } catch {
    return undefined
  }
}

/**
 * Makes the changes again on the glossary as it is now, and gives the terms of
 * those that do not fit any more. Not the whole table as it stood: the glossary
 * can have been fetched meanwhile, and a table from before could only be
 * refused by the server.
 */
function putBack(rows: EffectiveRow[], { added, changed, deleted }: GlossaryDiff): { model: EditorModel; missed: string[] } {
  const model = createModel(rows, 'db')
  const missed: string[] = []
  const free = new Set(model.rows)
  const take = (was: EffectiveRow) => {
    for (const row of free) {
      if (row.origin !== was.origin || FIELDS.some((field) => row[field] !== was[field])) continue
      free.delete(row)
      return row
    }
    missed.push(was.term)
    return undefined
  }
  const fill = (id: number, values: GlossaryRow): void => FIELDS.forEach((field) => setCell(model, id, field, values[field]))
  // All of them found before the first is changed, or a changed row could be
  // taken for another one that was like it is now.
  const toChange = changed.map(({ from, to }) => ({ row: take(from), to }))
  const toDelete = deleted.map(take)
  for (const { row, to } of toChange) if (row) fill(row.id, to)
  for (const row of toDelete) if (row) row.deleted = true
  for (const values of added) fill(addRow(model), values)
  return { model, missed }
}

export function sessionHost({ api, storage, pick = pickCsv }: SessionHostOptions): EditorHost {
  let locale = ''
  let isFirst = true
  const forget = (): void => {
    try {
      storage?.removeItem(KEPT + locale)
    } catch {
      // ignored: what is left is put on the glossary at the next visit, and seen there
    }
  }
  const kept = (): GlossaryDiff | undefined => {
    try {
      return readKept(storage?.getItem(KEPT + locale) ?? null)
    } catch {
      return undefined
    }
  }

  /** After either, what is on the page is what is written, or is dropped as the person was told. */
  async function written(path: string, body: unknown): Promise<SaveResult> {
    const result = await sent(api.post(path, body))
    // Now, and not when it is loaded again: that can fail, and what is written
    // would be offered once more.
    if (result.ok) forget()
    return result
  }

  return {
    saveLabel: 'Save',

    async load(): Promise<LoadedGlossary> {
      const loaded = await api.get<LoadedGlossary & { rows: EffectiveRow[] }>('/api/glossary')
      locale = loaded.locale
      // Loaded once more it is after a save, or by the button that says that the
      // changes are dropped.
      const before = isFirst ? kept() : undefined
      isFirst = false
      if (before === undefined) {
        forget()
        return loaded
      }
      const { model, missed } = putBack(loaded.rows, before)
      const left = missed.length === 0 ? '' : ` ${missed.length} of them ${missed.length === 1 ? 'is left out, because its term has' : 'are left out, because their terms have'} changed since: ${missed.join(', ')}.`
      return { ...loaded, model, notice: `Your changes from before are here again. They are not saved yet.${left}` }
    },

    save: (m, stamp) => written('/api/glossary/save', { locale, stamp, diff: diffOf(m) }),
    discard: (stamp) => written('/api/glossary/discard', { locale, stamp }),

    async openFile() {
      const picked = await pick()
      return picked === undefined ? undefined : importedFrom(picked, locale)
    },

    persist(m) {
      const diff = diffOf(m)
      if (diff.added.length + diff.changed.length + diff.deleted.length === 0) return forget()
      if (storage === undefined) return NOT_KEPT
      try {
        storage.setItem(KEPT + locale, JSON.stringify(diff))
      } catch {
        return NOT_KEPT
      }
    },

    settings: {
      load: () => api.get('/api/glossary/settings'),
      async save(settings) {
        try {
          await api.put('/api/glossary/settings', settings)
        } catch (err) {
          return `The settings were not kept: ${messageOf(err)}`
        }
      },
    },
  }
}
