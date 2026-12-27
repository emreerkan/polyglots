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
  constructor(readonly problem: SetupProblem) {
    super(problem)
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
  const { message = '', code } = (err ?? {}) as { message?: string; code?: unknown }
  if (/Update polyglots/.test(message)) return 'too-new'
  if (/^No (glossary entries found|polyglots-data entry)/.test(message)) return 'nothing-there'
  if (/^GET \S+ (failed: 404\b)/.test(message)) return 'nothing-there'
  if (/^GET \S+ (failed|timed out|stalled|answered with no body)|^fetch failed/.test(message)) return 'no-answer'
  // A file system's, or the database's: full, locked, or not to be written.
  if (typeof code === 'string' && /^(E[A-Z]+|SQLITE_\w+)$/.test(code)) return 'disk'
  if (/polyglots-data|manifest|sha512|larger than|not UTF-8|^Failed to import|^Invalid TMX/.test(message)) return 'unreadable'
  return 'unknown'
}

/**
 * Starts work of a kind, unless there is some going, and does not wait for it.
 * `say` replaces what is known of it while it goes.
 */
export function startWork<K extends Kind>(services: Services, kind: K, first: Said<K>, work: (say: (now: Said<K>) => void) => Promise<Ended<K>>): SetupWorks {
  const all = worksOf(services)
  if (all[kind]?.state === 'running') throw new ApiError(409, 'This is under way already. Wait for it to end.')
  const startedAt = Date.now()
  const put = (entry: object): void => void Object.assign(all, { [kind]: { ...entry, startedAt } })
  const say = (now: Said<K>): void => put({ ...now, state: 'running' })
  say(first)
  services.changes.tell('setup')
  void services.busy
    .while(() => work(say))
    .then(
      (result) => put({ ...result, state: 'done' }),
      (err: unknown) => {
        if (err instanceof SetupCancelled) delete all[kind]
        else put({ ...aboutOf(first), state: 'failed', problem: problemOf(err) })
      },
    )
    // After the work has ended for `busy` too, so a page that asks at once is
    // not told of work that is over.
    .then(() => services.changes.tell('setup'))
  return all
}

/** What stays true of work when it fails. */
function aboutOf(entry: object): object {
  const { done: _done, total: _total, stage: _stage, signInUrl: _url, ...about } = entry as Record<string, unknown>
  return about
}
