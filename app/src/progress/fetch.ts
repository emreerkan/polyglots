import { overall, type FileTrack, type Overall } from './batch.js'
import type { ReviewEvent, TranslateEvent } from './events.js'
import { sortByItem, type Item } from './items.js'
import { reduceReviewProgress, type ReviewProgressState } from './review.js'
import { reduceProgress, type ProgressState } from './translate.js'

// A fetch from its first lookup to its last file: what became of each project
// of the list, from the events that src/cli/fetch.ts writes.
//
// The shapes of the lookups and the downloads are written out here and not
// taken from src/commands/fetch.ts, which brings Node's types into the page.
// test/progress/fetch.test.ts holds the two together. `get` has what the page
// can ask for, which leaves out the approved strings: only the command has those.

/** What a line of the list turned out to be. A line can bring more than one: a plugin its readme, and a release of WordPress its parts. */
export type Checked =
  | { input: string; state: 'ready'; type: string; slug: string; branch?: string; count: number }
  | { input: string; state: 'empty' | 'not-found' | 'unreachable'; reason: string }

export interface Suggestion {
  path: string
  name: string
}

type ItemEvent = (
  | { type: 'item-start'; t: number }
  | { type: 'item-end'; t: number; outcome: { state: 'done' | 'failed' | 'stopped'; reason?: string; summary?: object } }
) & { item: Item }

export type FetchEvent =
  | { type: 'projects'; get: 'waiting' | 'untranslated'; locale: string; parallel: number; inputs: string[] }
  | { type: 'check'; input: string; state: 'checking' }
  | { type: 'check'; input: string; state: 'checked'; results: Checked[] }
  | { type: 'suggested'; input: string; projects: Suggestion[] }
  | { type: 'download'; input: string; state: 'downloading' }
  | { type: 'download'; input: string; state: 'downloaded'; result: { state: 'fetched' | 'kept'; file: string } | { state: 'failed'; reason: string } }
  | ItemEvent

/**
 * queued: not looked up yet. nothing: it is there, with no string to work on.
 * ready: it waits for its download. downloaded: it waits for its turn.
 * stopped: begun and not gone through. refused: the agent would not work on
 * it. not-started: the run ended before it came to it.
 */
export type ProjectState =
  | 'queued' | 'checking' | 'nothing' | 'not-found' | 'unreachable'
  | 'ready' | 'downloading' | 'downloaded'
  | 'working' | 'done' | 'failed' | 'stopped' | 'refused' | 'not-started'

export interface ProjectProgress {
  input: string
  state: ProjectState
  /** How many strings there are to work on, once that is known. */
  count?: number
  /** Why it has come to nothing, in the words of the run. */
  reason?: string
  /** What it may have been meant as, when there is no such project. */
  suggestions: Suggestion[]
  /** The file was there already and was not downloaded again. */
  isKept?: true
  /** How its own run goes. One of the two, once it has begun. */
  review?: ReviewProgressState
  translate?: ProgressState
}

export interface FetchProgressState {
  phase: 'checking' | 'downloading' | 'working' | 'over'
  get?: 'waiting' | 'untranslated'
  locale?: string
  projects: ProjectProgress[]
  // Lines of the list, which can be fewer than the projects.
  checked: number
  toCheck: number
  downloaded: number
  toDownload: number
  /** The files together, once there is one to work on. */
  overall?: Overall
}

export interface ReduceFetchOptions {
  /** The clock, for the time that is left. */
  now: number
  /** What the person has told the run. The files never hear of it. */
  held?: 'pause' | 'stop' | undefined
  /** The run has ended, with or without a last word. */
  isOver?: boolean
}

const STATE_OF: Record<Exclude<Checked['state'], 'ready'>, ProjectState> = { empty: 'nothing', 'not-found': 'not-found', unreachable: 'unreachable' }

/** What a project that goes on comes to when its run is over. */
const LEFT: Partial<Record<ProjectState, ProjectState>> = {
  queued: 'not-started', checking: 'not-started', ready: 'not-started', downloading: 'not-started', downloaded: 'not-started', working: 'stopped',
}

/** As endOfJob in src/commands/fetch-report.ts tells them apart. */
function endOf({ state, reason, summary }: Extract<FetchEvent, { type: 'item-end' }>['outcome']): Pick<ProjectProgress, 'state' | 'reason'> {
  if (state === 'failed') return { state: 'failed', ...(reason === undefined ? {} : { reason }) }
  if (state === 'stopped') return reason === undefined ? { state: 'not-started' } : { state: 'refused', reason }
  const { pending, stopped, failed } = (summary ?? {}) as { pending?: number; stopped?: string; failed?: string }
  if (failed !== undefined) return { state: 'failed', reason: failed }
  const isWhole = summary !== undefined && 'reviewed' in summary ? pending === 0 : stopped === undefined
  return { state: isWhole ? 'done' : 'stopped' }
}

export function reduceFetch(events: ReadonlyArray<FetchEvent>, { now, held, isOver = false }: ReduceFetchOptions): FetchProgressState {
  // By the line that brought them, so each stands where the person wrote it.
  const lines = new Map<string, ProjectProgress[]>()
  const known = new Set<string>()
  let list: Extract<FetchEvent, { type: 'projects' }> | undefined
  let checked = 0

  // Each once: a release brings its parts and a plugin its readme, and another
  // line of the list can name one of them. The first has its events.
  const rows = (): ProjectProgress[] => {
    const seen = new Map<string, ProjectProgress>()
    for (const project of [...lines.values()].flat()) if (!seen.has(project.input)) seen.set(project.input, project)
    return [...seen.values()]
  }
  const find = (input: string): ProjectProgress | undefined => rows().find((project) => project.input === input)
  const patch = (input: string, what: Partial<ProjectProgress>): void => {
    const project = find(input)
    if (project) Object.assign(project, what)
  }

  const { items, rest } = sortByItem(events)
  for (const e of rest) {
    switch (e.type) {
      case 'projects':
        list = e
        for (const input of e.inputs) lines.set(input, [{ input, state: 'queued', suggestions: [] }])
        break
      case 'check':
        if (e.state === 'checking') {
          lines.set(e.input, [{ input: e.input, state: 'checking', suggestions: [] }])
          break
        }
        checked += 1
        lines.set(
          e.input,
          e.results.flatMap((r): ProjectProgress[] => {
            if (r.state !== 'ready') return [{ input: r.input, state: STATE_OF[r.state], reason: r.reason, suggestions: [] }]
            // Two lines can name one project. It is run once, for the first.
            const key = `${r.type}/${r.slug}/${r.branch ?? ''}`
            if (known.has(key)) return []
            known.add(key)
            return [{ input: r.input, state: 'ready', count: r.count, suggestions: [] }]
          }),
        )
        break
      case 'suggested':
        patch(e.input, { suggestions: e.projects })
        break
      case 'download':
        if (e.state === 'downloading') patch(e.input, { state: 'downloading' })
        else if (e.result.state === 'failed') patch(e.input, { state: 'failed', reason: e.result.reason })
        else patch(e.input, { state: 'downloaded', ...(e.result.state === 'kept' ? { isKept: true } : {}) })
    }
  }

  const action = list?.get === 'untranslated' ? 'translate' : 'review'
  const toDownload = rows().filter((project) => project.count !== undefined)
  const downloaded = toDownload.filter(({ state }) => state !== 'ready' && state !== 'downloading').length
  const isChecking = list === undefined || checked < lines.size

  const tracks = new Map<string, FileTrack>()
  for (const project of toDownload) {
    if (project.state === 'downloaded') tracks.set(project.input, { input: project.input, state: 'queued', events: [], entries: project.count ?? 0 })
  }
  for (const { item, events: own } of items) {
    const project = find(item.input)
    const start = own.find((e) => e.type === 'item-start')
    const end = own.find((e) => e.type === 'item-end')
    // What a run says itself, among which the two are left without a trace.
    const said = own as unknown as Array<ReviewEvent | TranslateEvent>
    tracks.set(item.input, {
      input: item.input,
      state: end ? 'finished' : 'running',
      ...(start ? { startedAt: start.t } : {}),
      ...(end ? { endedAt: end.t } : {}),
      events: said,
      entries: project?.count ?? 0,
    })
    if (!project) continue
    Object.assign(project, end ? endOf(end.outcome) : { state: 'working' })
    if (project.state === 'not-started') continue
    if (action === 'review') project.review = reduceReviewProgress(said as ReviewEvent[])
    else project.translate = reduceProgress(said as TranslateEvent[])
  }

  const projects = rows()
  if (isOver) for (const project of projects) project.state = LEFT[project.state] ?? project.state
  const startedAt = Math.min(now, ...[...tracks.values()].flatMap((track) => track.startedAt ?? []))
  return {
    phase: isOver ? 'over' : isChecking ? 'checking' : downloaded < toDownload.length ? 'downloading' : 'working',
    ...(list ? { get: list.get, locale: list.locale } : {}),
    projects,
    checked,
    toCheck: lines.size,
    downloaded,
    toDownload: toDownload.length,
    ...(tracks.size === 0
      ? {}
      : { overall: overall([...tracks.values()], { parallel: list?.parallel ?? 1, now, startedAt, action, ...(held === undefined ? {} : { held }) }) }),
  }
}
