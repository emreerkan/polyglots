// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://127.0.0.1:29118/" }
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LOOK_EVERY_MS, SIGN_IN_WAIT_MS, waitForServer } from '../../../web/installed/wait.js'
import { otherTabStores, serve } from '../helpers.js'

// The page of a window whose server does not run.

let answer: () => Response
let reload: ReturnType<typeof vi.fn<() => void>>
let end: (() => void) | undefined

beforeEach(() => {
  vi.useFakeTimers()
  history.replaceState(null, '', '/review/12')
  answer = () => { throw new TypeError('Failed to fetch') }
  reload = vi.fn<() => void>()
})
afterEach(() => {
  end?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const health = (value: unknown) => () => new Response(JSON.stringify(value))
const begin = () => {
  const asked = serve(() => answer())
  end = waitForServer(reload)
  return asked
}

it('asks until polyglots answers, and loads the same place again', async () => {
  const asked = begin()
  await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS * 3)
  expect(asked.length).toBeGreaterThanOrEqual(3)
  expect(new Set(asked.map(({ path }) => path))).toEqual(new Set(['/api/health']))
  // Nothing goes with it that is worth something to whoever listens there.
  expect(asked.every(({ headers }) => [...headers].length === 0)).toBe(true)
  answer = health({ polyglots: true })
  await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS + SIGN_IN_WAIT_MS)
  expect(reload).toHaveBeenCalledTimes(1)
  expect(location.pathname).toBe('/review/12')
  const before = asked.length
  await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS * 3)
  expect(asked).toHaveLength(before)
})

// The shortcut opens a tab that signs this browser in. A window that comes
// first has no token yet, and has a second tab opened.
it('gives the tab of the shortcut a moment to sign in, and goes on as soon as it has', async () => {
  begin()
  answer = health({ polyglots: true })
  await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS + 100)
  expect(reload).not.toHaveBeenCalled()
  otherTabStores('polyglots-session', 'T2')
  expect(reload).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(SIGN_IN_WAIT_MS * 2)
  expect(reload).toHaveBeenCalledTimes(1)
})

it('is not taken in by another program on the port', async () => {
  begin()
  for (const other of [health({}), health(null), () => new Response('<html>'), () => new Response('{"polyglots":true}', { status: 500 })]) {
    answer = other
    await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS * 2 + SIGN_IN_WAIT_MS)
  }
  expect(reload).not.toHaveBeenCalled()
})

it('takes a code out of the address, which no server knows any more', () => {
  history.replaceState(null, '', '/auth?code=once')
  begin()
  expect(location.pathname + location.search).toBe('/')
})
