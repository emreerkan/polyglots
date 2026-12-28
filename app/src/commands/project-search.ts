import { searchProjectList, type ListedProject } from '../data/project-list.js'
import { searchDirectory, type FoundProject } from '../wporg/directory-search.js'
import type { HttpGet } from '../wporg/http.js'
import { isPathType, parseProjectLines, type ProjectRef } from '../wporg/projects.js'
import type { Resolution } from './fetch.js'

export type SearchSource = 'listed' | 'plugins' | 'themes'

export interface ProjectResults {
  // Core, meta and app projects, from polyglots-data's list.
  listed: FoundProject[]
  plugins: FoundProject[]
  themes: FoundProject[]
  // The sources that did not answer. Theirs are empty above.
  failed: SearchSource[]
}

export interface ProjectSearch {
  /** The full answer for a `searchKey`, when this process has it already. */
  kept(key: string): ProjectResults | undefined
  /** Rejects only when cancelled: a source that fails is named in `failed`. */
  search(key: string, signal: AbortSignal): Promise<ProjectResults>
}

const SOURCES: readonly SearchSource[] = ['listed', 'plugins', 'themes']
const MIN_LENGTH = 3
// Results wait for every source, and the list comes from GitHub in two
// requests. Past this it is reported as not answering, and goes on loading for
// the next search.
const LIST_WAIT_MS = 5_000

/**
 * The text a search is asked and kept under, or undefined for text that is not
 * one: too short to mean anything, or a path or URL, which name a project
 * already.
 */
export function searchKey(text: string): string | undefined {
  const key = text.trim().replace(/\s+/g, ' ').toLowerCase()
  return [...key].length < MIN_LENGTH || key.includes('/') || /^https?:/.test(key) ? undefined : key
}

// Each is about 30 rows. The web interface's server can be up for weeks, and
// answers everything that is typed there.
const MAX_KEPT = 200

/**
 * Searches for projects by name, keeping the last answers for the life of the
 * process: going back from "yoast seo" to "yoast" shows what was there. Kept
 * per source, so a search one source failed asks only that one again.
 *
 * The three are asked together and answered together. Rows that arrived one
 * source at a time would move the one under the cursor as enter was pressed.
 */
export function createProjectSearch(deps: { http: HttpGet; loadList: () => Promise<ListedProject[]>; listWaitMs?: number }): ProjectSearch {
  const answers = new Map<string, Partial<Record<SearchSource, FoundProject[]>>>()
  // Shared by every search and not cancelled with one: it is asked once.
  let list: Promise<ListedProject[]> | undefined
  const loaded = () => {
    list ??= deps.loadList().catch((err: unknown) => {
      list = undefined
      throw err
    })
    return list
  }
  const ask: Record<SearchSource, (key: string, signal: AbortSignal) => Promise<FoundProject[]>> = {
    listed: async (key) => searchProjectList(await inTime(loaded(), deps.listWaitMs ?? LIST_WAIT_MS), key),
    plugins: (key, signal) => searchDirectory('wp-plugins', key, { http: deps.http, signal }),
    themes: (key, signal) => searchDirectory('wp-themes', key, { http: deps.http, signal }),
  }
  const kept = (key: string): ProjectResults | undefined => {
    const { listed, plugins, themes } = answers.get(key) ?? {}
    return listed && plugins && themes ? { listed, plugins, themes, failed: [] } : undefined
  }
  return {
    kept,
    async search(key, signal) {
      const known = answers.get(key) ?? {}
      const failed: SearchSource[] = []
      await Promise.all(
        SOURCES.filter((source) => known[source] === undefined).map(async (source) => {
          try {
            const rows = await ask[source](key, signal)
            if (signal.aborted) return
            answers.set(key, { ...answers.get(key), [source]: rows })
            if (answers.size > MAX_KEPT) answers.delete(answers.keys().next().value!)
          } catch {
            failed.push(source)
          }
        }),
      )
      signal.throwIfAborted()
      const { listed = [], plugins = [], themes = [] } = answers.get(key) ?? {}
      return { listed, plugins, themes, failed: SOURCES.filter((s) => failed.includes(s)) }
    },
  }
}

async function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer after ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

/** Not left to the search: it waits for all its sources, and the list of core projects is not cancelled with one search. */
async function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let leave = () => {}
  const aborted = new Promise<never>((_resolve, reject) => {
    leave = () => reject(signal.reason)
    signal.addEventListener('abort', leave, { once: true })
  })
  try {
    return await Promise.race([work, aborted])
  } finally {
    signal.removeEventListener('abort', leave)
  }
}

const SHOWN: Record<SearchSource, number> = { listed: 3, plugins: 5, themes: 3 }

const names = (ref: ProjectRef, row: FoundProject): boolean =>
  // A bare slug is a theme or a plugin, not yet known which.
  ref.type === undefined
    ? !isPathType(row.type) && ref.slug === row.slug
    : ref.type === row.type &&
      (ref.slug === row.slug || (ref.type === 'wp' && ref.slug === 'dev' && row.slug.startsWith('dev/')))

/**
 * The rows to show, best first, without the projects already on the list.
 *
 * `onList` says that the text names one of those. Its row is gone, so the first
 * one left is a different project, and enter must not take it for the one that
 * was typed.
 */
export function arrangeResults(key: string, results: ProjectResults, list: readonly ProjectRef[]): { rows: FoundProject[]; onList: boolean } {
  const text = searchKey(key) ?? key
  const slug = text.replaceAll(' ', '-')
  const all = [...results.listed, ...results.plugins, ...results.themes]
  const hidden = (row: FoundProject) => list.some((ref) => names(ref, row))
  const onList = list.some((ref) => ref.slug === slug) || all.some((row) => row.name.toLowerCase() === text && hidden(row))

  const exact = [...results.plugins, ...results.themes].filter((row) => row.slug === slug && !hidden(row))
  const rest = SOURCES.flatMap((source) => results[source].filter((row) => !hidden(row) && !exact.includes(row)).slice(0, SHOWN[source]))
  return { rows: [...exact, ...rest], onList }
}

// Each is two requests to WordPress.org. A list with more lines than this not
// found is the wrong list, not a few names to correct.
const MAX_SUGGESTED = 5
const SUGGESTIONS = 3

const squash = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/**
 * What each project that was not found may have been meant as, by its input.
 *
 * Only a result that has every word of what was typed: the directory never
 * comes back empty-handed for ordinary words, and answers "my custom plugin"
 * with hide-my-wp. No suggestion is better than a wrong one. It does not
 * correct a misspelling either, so one of those gets none.
 *
 * Nothing here fails the caller but its own signal. A search that did not
 * answer suggests nothing.
 */
export async function suggestProjects(
  resolutions: readonly Resolution[],
  search: ProjectSearch,
  signal: AbortSignal = new AbortController().signal,
): Promise<Map<string, FoundProject[]>> {
  const found = new Map<string, FoundProject[]>()
  const list = parseProjectLines(resolutions.map((r) => r.input).join('\n'))
  const missing = resolutions.filter((r) => r.state === 'not-found' && !/^https?:/i.test(r.input))
  for (const { input } of missing.slice(0, MAX_SUGGESTED)) {
    // The slug without its type or branch, and the last part of a path.
    const slug = parseProjectLines(input)[0]?.slug.split('/').at(-1) ?? ''
    const key = searchKey(slug.replace(/[-_]+/g, ' '))
    if (key === undefined) continue
    signal.throwIfAborted()
    const results = await unlessAborted(search.search(key, signal), signal)
    if (results.failed.length === SOURCES.length) break
    const words = key.split(' ').map(squash)
    const rows = arrangeResults(key, results, list).rows.filter((row) => {
      const text = `${squash(row.name)} ${squash(row.slug)}`
      return words.every((word) => text.includes(word))
    })
    if (rows.length > 0) found.set(input, rows.slice(0, SUGGESTIONS))
  }
  return found
}
