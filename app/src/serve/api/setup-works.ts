import { RulesFileError } from '../../rules/load.js'
import type { SetupProblem, SetupWorks } from '../api-types.js'
import { ApiError } from '../router.js'
import type { Services } from '../services.js'

// The setup's long work: an import, a sync, the setup of an AI. It goes on in
// the server while the page is closed or loaded again, so it belongs to the
// server and not to the request that started it. Nothing is written down: what
// was going when the server ended is started again by the person, and each of
// these leaves what was there as it was until it has all of the new.

type Kind = keyof SetupWorks
type Entry<K extends Kind> = NonNullable<SetupWorks[K]>
// Over each member of a union by itself, or the parts that differ are lost.
type Part<T, State, Known> = T extends { state: State } ? Omit<T, Known extends string ? Known : never> : never
type Said<K extends Kind> = Part<Entry<K>, 'running', 'state' | 'startedAt'>
type Ended<K extends Kind> = Part<Entry<K>, 'done', 'state' | 'startedAt'>

const works = new WeakMap<Services, SetupWorks>()

export function worksOf(services: Services): SetupWorks {
  const found = works.get(services) ?? {}
  works.set(services, found)
  return found
}

/** A failure that is known by its name already. */
export class SetupFailure extends Error {
  /** reason: what the server is told of it, when there is more to say. */
  constructor(readonly problem: SetupProblem, reason: string = problem) {
    super(reason)
  }
}

/** Thrown by work that the person ended: nothing is left to say of it. */
export class SetupCancelled extends Error {}

/**
 * Which problem an error of the engine is. By its words, since it has no other
 * mark: the tests make each of them with the engine itself, so a message that
 * is worded anew fails there and does not become "unknown" unseen.
 */
export function problemOf(err: unknown): SetupProblem {
  if (err instanceof SetupFailure) return err.problem
  if (err instanceof RulesFileError) return 'unreadable'
  const { message = '', code } = (err ?? {}) as { message?: string; code?: unknown }
  if (/Update polyglots/.test(message)) return 'too-new'
  if (/^No (glossary entries found|polyglots-data entry)/.test(message)) return 'nothing-there'
  if (/^GET \S+ failed: 404\b/.test(message)) return 'nothing-there'
  if (/^GET \S+ (failed|timed out|stalled|answered with no body)|^fetch failed/.test(message)) return 'no-answer'
  // A file system's, or the database's: full, locked, or not to be written.
  if (typeof code === 'string' && /^(E[A-Z]+|SQLITE_\w+)$/.test(code)) return 'disk'
  if (/polyglots-data|manifest|sha512|larger than|not UTF-8|^Failed to import|^Invalid TMX/.test(message)) return 'unreadable'
  return 'unknown'
}

/**
 * Starts work of a kind, unless there is some going, and does not wait for it.
 * `say` replaces what is known of it while it goes, and does nothing after:
 * a program that was ended can still have a line on its way. Work that heeds
 * the signal can be ended by the person.
 *
 * The glossary and the memory are in one database. A file is written into it by
 * a process of its own, in one piece that can take seconds, and a write of the
 * server's would hold up everybody until then. So neither goes beside a file.
 */
export function startWork<K extends Kind>(services: Services, kind: K, first: Said<K>, work: (say: (now: Said<K>) => void, signal: AbortSignal) => Promise<Ended<K>>): SetupWorks {
  const all = worksOf(services)
  const held = heldBy(all, kind, 'from' in first && first.from === 'file')
  if (held === 'itself') throw new ApiError(409, 'This is under way already. Wait for it to end.')
  if (held === 'file') throw new ApiError(409, 'Something else is being added just now. Wait for it to end, and try again.')
  const startedAt = Date.now()
  const put = (entry: object): void => void Object.assign(all, { [kind]: { ...entry, startedAt } })
  let isOver = false
  const say = (now: Said<K>): void => {
    if (!isOver) put({ ...now, state: 'running' })
  }
  const stop = new AbortController()
  stops.set(services, { ...stops.get(services), [kind]: stop })
  say(first)
  services.changes.tell('setup')
  void services.busy
    .while(() => work(say, stop.signal))
    .then(
      (result) => {
        isOver = true
        put({ ...result, state: 'done' })
      },
      (err: unknown) => {
        isOver = true
        if (stop.signal.aborted || err instanceof SetupCancelled) {
          delete all[kind]
          return
        }
        const problem = problemOf(err)
        put({ ...aboutOf(first), state: 'failed', problem })
        // No fault of anybody's: most locales have no memory and no rules.
        if (problem === 'nothing-there') return
        services.onError(new Error(`Setup, ${kind}, ${problem}: ${shortly(err instanceof Error ? err.message : String(err))}`))
      },
    )
    // After the work has ended for `busy` too, so a page that asks at once is
    // not told of work that is over.
    .then(() => {
      beginWaiting(services)
      services.changes.tell('setup')
    })
  return all
}

/** What work of a kind has to wait for: the last one of its kind, or a file that is read into the database. */
function heldBy(all: SetupWorks, kind: Kind, isFile: boolean): 'itself' | 'file' | undefined {
  if (all[kind]?.state === 'running') return 'itself'
  const other = kind === 'glossary' ? all.memory : kind === 'memory' ? all.glossary : undefined
  return other?.state === 'running' && (isFile || other.from === 'file') ? 'file' : undefined
}

// The downloads that wait for their turn, the last one asked for of each kind.
type Waiting = Partial<Record<Kind, { locale: string; begin: () => void }>>
const queues = new WeakMap<Services, Waiting>()

/** The locale that each waiting download is for. */
export const waitingOf = (services: Services): Partial<Record<Kind, string>> =>
  Object.fromEntries(Object.entries(queues.get(services) ?? {}).map(([kind, { locale }]) => [kind, locale]))

/**
 * Begins a download now, or as soon as what holds it has ended. For what the
 * server begins by itself: a refusal, as startWork gives it to a person who
 * has pressed a button, would reach somebody who has asked for nothing.
 * `begin` calls startWork, or finds that it is not wanted any more.
 */
export function beginWhenFree(services: Services, kind: Kind, locale: string, begin: () => void): void {
  if (heldBy(worksOf(services), kind, false) === undefined) return begin()
  queues.set(services, { ...queues.get(services), [kind]: { locale, begin } })
  services.changes.tell('setup')
}

export function dropWaiting(services: Services, kind: Kind): void {
  delete queues.get(services)?.[kind]
}

function beginWaiting(services: Services): void {
  for (const [kind, { begin }] of Object.entries(queues.get(services) ?? {}) as Array<[Kind, NonNullable<Waiting[Kind]>]>) {
    if (heldBy(worksOf(services), kind, false) !== undefined) continue
    dropWaiting(services, kind)
    begin()
  }
}

/** Forgets that the last work of a kind has failed, once the person has decided to do without what it was for. */
export function forgetFailure(services: Services, kind: Kind): void {
  const all = worksOf(services)
  if (all[kind]?.state === 'failed') delete all[kind]
}

// What ends the work of each kind.
const stops = new WeakMap<Services, Partial<Record<Kind, AbortController>>>()

export const cancelWork = (services: Services, kind: Kind): void => stops.get(services)?.[kind]?.abort()

/** Ends all of it, for a server that stops. What waits first, or it would begin in the place of what has just ended. */
export function stopWorks(services: Services): void {
  queues.delete(services)
  for (const stop of Object.values(stops.get(services) ?? {})) stop.abort()
}

const LONGEST_REASON = 300

/** A reason as one line for a terminal. The first line only: those that follow quote the file. */
const shortly = (reason: string): string =>
  reason
    .split(/[\r\n]/)[0]!
    .replace(/\x1b\[[0-9;?]*[A-Za-z]|\p{Cc}/gu, '')
    .slice(0, LONGEST_REASON)

/** What stays true of work when it fails. */
function aboutOf(entry: object): object {
  const { done: _done, total: _total, stage: _stage, signInUrl: _url, ...about } = entry as Record<string, unknown>
  return about
}
