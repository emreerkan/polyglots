import { statSync } from 'node:fs'
import type { FileCheck } from './api-types.js'
import { askOwnProcess, NoAnswer } from './own-process.js'
import { ApiError } from './router.js'
import type { Services } from './services.js'

// Whether a catalogue can be read, before a run is started over it. A count of
// its lines says nothing of that, and a run that fails at once is a poor way to
// find out. So it is read with the loader that a run has.
//
// In a process of its own. Measured on a Mac: 5 MB keep the thread for 0.3
// seconds, 50 MB for 3.3 and take 2 GB of memory, and 400 MB end the process
// after 12 seconds because it may have no more, as they would end the run. That
// is also why one is read at a time.

type Settled = Extract<FileCheck, { state: 'ready' | 'unreadable' }> | { state: 'unchecked' }

interface Check {
  path: string
  mtimeMs: number
  size: number
  askedAt: number
  result?: Settled
  /** When a result ends that says nothing of the file, and so is not kept. */
  until?: number
  /** Settles when there is a result, or when there will be none. */
  over: Promise<void>
  end: () => void
  stop: AbortController
}

interface Checks {
  byPath: Map<string, Check>
  waiting: Check[]
  going?: Check
}

const all = new WeakMap<Services, Checks>()

// How long a question waits for its answer, or a small file would be said to
// be checked for a moment that nobody can read.
const PATIENCE_MS = 300
// The page asks twice a second. Who has asked for so long no more has chosen
// another file, or is gone.
const FORGOTTEN_MS = 3000
const KEPT = 200
// Ten times what the 400 MB took to fail, for a computer that is much slower.
const LIMIT_MS = 120_000

/**
 * How the file stands: its result when it was read as it is on the disk now,
 * or that it is being read. The page asks again until it is known. A file that
 * nobody asks about any more makes way for the next one.
 */
export async function checkFile(services: Services, path: string): Promise<FileCheck> {
  const checks = all.get(services) ?? { byPath: new Map<string, Check>(), waiting: [] }
  all.set(services, checks)
  const { mtimeMs, size } = statSync(path)
  let check = checks.byPath.get(path)
  if (check === undefined || check.mtimeMs !== mtimeMs || check.size !== size || Date.now() > (check.until ?? Infinity)) {
    if (check !== undefined) forget(checks, check)
    let end!: () => void
    const over = new Promise<void>((resolve) => (end = resolve))
    check = { path, mtimeMs, size, askedAt: 0, over, end, stop: new AbortController() }
    checks.byPath.set(path, check)
    checks.waiting.push(check)
    // The oldest, which costs no more than to read it once more.
    if (checks.byPath.size > KEPT) forget(checks, checks.byPath.values().next().value!)
  }
  check.askedAt = Date.now()
  if (checks.going !== undefined && isForgotten(checks.going)) forget(checks, checks.going)
  next(checks)
  if (check.result === undefined) {
    let timer: NodeJS.Timeout | undefined
    await Promise.race([check.over, new Promise((resolve) => (timer = setTimeout(resolve, PATIENCE_MS)))])
    clearTimeout(timer)
  }
  return check.result ?? { state: 'checking' }
}

const isForgotten = (check: Check): boolean => Date.now() - check.askedAt > FORGOTTEN_MS

function forget(checks: Checks, check: Check): void {
  if (checks.byPath.get(check.path) === check) checks.byPath.delete(check.path)
  checks.waiting = checks.waiting.filter((one) => one !== check)
  check.stop.abort()
  check.end()
}

function next(checks: Checks): void {
  if (checks.going !== undefined) return
  const check = checks.waiting.shift()
  if (check === undefined) return
  if (isForgotten(check)) {
    forget(checks, check)
    return next(checks)
  }
  checks.going = check
  const limit = setTimeout(() => check.stop.abort(LATE), LIMIT_MS)
  void askOwnProcess<Settled>('check-child', [check.path], check.stop.signal)
    .catch((err: unknown): Settled =>
      // A run over it would end the same way. Any other end is that of the
      // check, and not of the file.
      err instanceof NoAnswer && err.isOutOfMemory ? { state: 'unreadable', reason: 'It is too large to be read on this computer.' } : { state: 'unchecked' },
    )
    .then((result) => {
      clearTimeout(limit)
      delete checks.going
      const isForgone = check.stop.signal.aborted && check.stop.signal.reason !== LATE
      // One that was changed meanwhile is read anew with the next question.
      if (!isForgone && isAsItWas(check)) {
        check.result = result
        // Long enough for every window that has asked, which would begin it
        // anew without an answer, time and again.
        if (result.state === 'unchecked') check.until = Date.now() + FORGOTTEN_MS
      } else forget(checks, check)
      check.end()
      next(checks)
    })
}

const LATE = 'too late'

/**
 * Has a run not start with a file that is known to be unreadable, in the words
 * of the row, for a page that asks all the same. Only by what is known: to
 * read the file here would hold up the start.
 */
export function refuseUnreadable(services: Services, path: string): void {
  const check = all.get(services)?.byPath.get(path)
  if (check?.result?.state === 'unreadable' && isAsItWas(check)) throw new ApiError(409, `This file cannot be read. ${check.result.reason}`)
}

function isAsItWas({ path, mtimeMs, size }: Check): boolean {
  try {
    const now = statSync(path)
    return now.mtimeMs === mtimeMs && now.size === size
  } catch {
    return false
  }
}
