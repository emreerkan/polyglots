import type Database from 'better-sqlite3'
import type { Locale, TmEntry } from '../types.js'

/**
 * The rows of polyglots-data that a newer build does not have any more: the
 * wordings that a locale has corrected since. A fetch only adds, so without
 * this they stay beside the new ones, and count as approved as well.
 *
 * A row is known for polyglots-data's by its date. A fetch gives its rows the
 * build's own time, to the millisecond, while an import and the memory's editor
 * give the time at which they write. So a person's row is never taken for one,
 * not even with a wording that polyglots-data had too. The project would not do:
 * a person can name their own import wp/dev.
 */
export interface Replaced {
  rows: ReadonlyArray<{ id: number; date: string }>
  /**
   * How many stay because their project is not in the build, by project. A
   * project whose export failed is left out of a build, and comes back with the
   * next: its wordings are still right.
   */
  kept: ReadonlyArray<{ project: string; count: number }>
}

export interface Build {
  locale: Locale
  /** Every date a memory of this locale was published with. */
  builds: readonly string[]
  /** The projects in this build, with the name of the rows that have none. */
  projects: ReadonlySet<string>
}

interface Row {
  id: number
  source: string
  context: string
  target: string
  project: string | null
  date: string
}

const keyOf = (source: string, context: string, target: string): string => JSON.stringify([source, context, target])

export function findReplaced(db: Database.Database, { locale, builds, projects }: Build, entries: readonly TmEntry[]): Replaced {
  const rows: Array<{ id: number; date: string }> = []
  const kept = new Map<string, number>()
  if (builds.length > 0) {
    const inBuild = new Set(entries.map((e) => keyOf(e.source, e.context ?? '', e.target)))
    const held = db
      .prepare<[string, string], Row>(
        'SELECT id, source, context, target, project, updated_at AS date FROM tm WHERE locale = ? AND updated_at IN (SELECT value FROM json_each(?))',
      )
      .iterate(locale, JSON.stringify(builds))
    for (const { id, source, context, target, project, date } of held) {
      if (inBuild.has(keyOf(source, context, target))) continue
      if (project === null || projects.has(project)) rows.push({ id, date })
      else kept.set(project, (kept.get(project) ?? 0) + 1)
    }
  }
  return { rows, kept: [...kept].map(([project, count]) => ({ project, count })).sort((a, b) => b.count - a.count) }
}

/** How many of these the memory does not have yet. */
export function countAbsent(db: Database.Database, entries: readonly TmEntry[]): number {
  const has = db.prepare('SELECT 1 FROM tm WHERE source = ? AND locale = ? AND context = ? AND target = ?')
  const seen = new Set<string>()
  for (const e of entries) {
    if (has.get(e.source, e.locale, e.context ?? '', e.target) === undefined) seen.add(keyOf(e.source, e.context ?? '', e.target))
  }
  return seen.size
}

/**
 * Removes them, all or none. By their date as well as by their number: between
 * the look and the yes the person can have imported one of them, which makes it
 * theirs.
 */
export function removeReplaced(db: Database.Database, { rows }: Replaced): number {
  const remove = db.prepare('DELETE FROM tm WHERE id = ? AND updated_at = ?')
  return db.transaction(() => rows.reduce((n, { id, date }) => n + remove.run(id, date).changes, 0))()
}
