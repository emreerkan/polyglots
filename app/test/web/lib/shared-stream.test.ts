// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createEvents, type Events } from '../../../web/lib/events.js'
import { createSession, TOKEN_KEY, type Session } from '../../../web/lib/session.js'
import type { Browser } from '../../../web/lib/shared-stream.js'
import { json, openStream, serve, type Asked } from '../helpers.js'

// Several windows of one browser: each has its own events, and they share the
// locks and the channel. Those two are made here, as the browser has them, so
// that a window can be closed, or hang, in the middle.

type Held = { lost: (err: Error) => void; window: Win; giveBack: () => void }
interface Waiting { window: Win; grant: () => void }

/** A window that hangs hears and does nothing, and what is said to it waits. */
class Win {
  hangs = false
  isClosed = false
  waiting: Array<() => void> = []
  does(work: () => void): void {
    if (this.isClosed) return
    if (this.hangs) this.waiting.push(work)
    else work()
  }
  wakes(): void {
    this.hangs = false
    this.waiting.splice(0).forEach((work) => work())
  }
  seen: number[] = []
  jobs = vi.fn()
  connections: string[] = []
  stops: Array<() => void> = []
  events!: Events
  session!: Session
}

let windows: Win[]
let said: unknown[]
let held: Held | undefined
let queue: Waiting[]
let streams: ReturnType<typeof openStream>[]
let run: Array<{ seq: number; event: { type: string; t: number } }>
let asked: Asked[]

function next(): void {
  if (held === undefined) queue.shift()?.grant()
}
function browserOf(own: Win): Browser {
  return {
    locks: {
      request: (_name: string, options: LockOptions, held_: () => unknown) =>
        new Promise<void>((resolve, reject) => {
          const grant = (): void => {
            const mine: Held = {
              window: own,
              giveBack: () => {
                if (held === mine) held = undefined
                next()
              },
              lost: (err) => own.does(() => reject(err)),
            }
            held = mine
            queueMicrotask(() =>
              own.does(() => {
                void Promise.resolve(held_()).then(() => {
                  resolve()
                  mine.giveBack()
                })
              }),
            )
          }
          if (options.steal) {
            held?.lost(new DOMException('stolen', 'AbortError'))
            return grant()
          }
          const waiting = { window: own, grant }
          queue.push(waiting)
          options.signal?.addEventListener('abort', () => {
            if (!queue.includes(waiting)) return
            queue = queue.filter((one) => one !== waiting)
            reject(new DOMException('aborted', 'AbortError'))
          })
          next()
        }),
    } as Browser['locks'],
    openChannel: () => {
      const channel = {
        window: own,
        onmessage: null as ((event: MessageEvent) => void) | null,
        postMessage(data: unknown) {
          said.push(data)
          for (const other of channels) {
            if (other !== channel) queueMicrotask(() => other.window.does(() => other.onmessage?.({ data: structuredClone(data) } as MessageEvent)))
          }
        },
        close: () => void channels.delete(channel),
      }
      channels.add(channel)
      return channel
    },
  }
}
let channels: Set<{ window: Win; onmessage: ((event: MessageEvent) => void) | null; postMessage(data: unknown): void; close(): void }>

const settle = () => vi.advanceTimersByTimeAsync(0)
const open = () => streams.filter((s) => !s.closed())
/** The run says one thing more, to whoever has a stream. */
function says(): void {
  const e = { seq: run.length, event: { type: 'x', t: run.length } }
  run.push(e)
  for (const s of open()) s.send({ job: 'a', ...e })
}

async function openWindow(browser?: (own: Win) => Browser): Promise<Win> {
  const own = new Win()
  own.session = createSession()
  await own.session.start()
  own.events = createEvents(own.session, (browser ?? browserOf)(own))
  own.events.onConnection(() => own.connections.push(own.events.connection()))
  own.stops = [own.events.onChanged('jobs', own.jobs), own.events.watchJob('a', ({ seq }) => own.seen.push(seq))]
  windows.push(own)
  await settle()
  return own
}
/** As the browser does it: nothing in the window runs any more, its requests end and its lock is free. */
function close(own: Win): void {
  own.isClosed = true
  for (const stop of own.stops) stop()
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.setItem(TOKEN_KEY, 'T1')
  windows = []
  said = []
  held = undefined
  queue = []
  channels = new Set()
  streams = []
  run = []
  asked = serve(({ path, signal }) => {
    if (path === '/api/events') {
      streams.push(openStream(signal))
      return streams.at(-1)!.response
    }
    const after = Number(new URL(path, 'http://127.0.0.1').searchParams.get('after') ?? -1)
    return json({ job: {}, events: run.filter(({ seq }) => seq > after), more: false })
  })
})
afterEach(() => {
  for (const { session } of windows) session.end()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('has one stream for ten windows, and each hears everything once', async () => {
  for (let i = 0; i < 10; i++) {
    await openWindow()
    says()
    await settle()
  }
  for (const { jobs } of windows) jobs.mockClear()
  open()[0]!.send({ changed: 'jobs' })
  says()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(streams).toHaveLength(1)
  expect(windows.map(({ seen }) => seen)).toEqual(windows.map(() => run.map(({ seq }) => seq)))
  expect(windows.map(({ jobs }) => jobs.mock.calls.length)).toEqual(windows.map(() => 1))
  expect(windows.every(({ events }) => events.isListening())).toBe(true)
})

it('goes on in another window when the one with the stream is closed, with nothing lost or doubled', async () => {
  const [first, second, third] = [await openWindow(), await openWindow(), await openWindow()]
  says()
  await settle()
  close(first)
  // While nobody has a stream.
  run.push({ seq: 1, event: { type: 'x', t: 1 } })
  second.jobs.mockClear()
  third.jobs.mockClear()
  await settle()
  expect(open()).toHaveLength(1)
  says()
  await settle()
  expect([second.seen, third.seen]).toEqual([[0, 1, 2], [0, 1, 2]])
  // A notice may have been lost, so each is told.
  expect([second.jobs.mock.calls.length, third.jobs.mock.calls.length]).toEqual([1, 1])
})

it('goes on in another window within seconds when the one with the stream hangs, and lets that one back in', async () => {
  const [first, second, third] = [await openWindow(), await openWindow(), await openWindow()]
  says()
  await settle()
  first.hangs = true
  run.push({ seq: 1, event: { type: 'x', t: 1 } })
  await vi.advanceTimersByTimeAsync(5000)
  says()
  await settle()
  expect([second.seen, third.seen]).toEqual([[0, 1, 2], [0, 1, 2]])
  expect(streams).toHaveLength(2)
  first.wakes()
  await settle()
  says()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(open()).toHaveLength(1)
  expect(streams).toHaveLength(2)
  expect(windows.map(({ seen }) => seen)).toEqual([[0, 1, 2, 3], [0, 1, 2, 3], [0, 1, 2, 3]])
})

it('gives the place back when the browser puts the window aside, and is there again after', async () => {
  const [first, second] = [await openWindow(), await openWindow()]
  // Both hear it here, as they share the page of the test. So the second goes on first.
  window.dispatchEvent(new Event('pagehide'))
  await settle()
  expect([open().length, held]).toEqual([0, undefined])
  run.push({ seq: 0, event: { type: 'x', t: 0 } })
  window.dispatchEvent(new Event('pageshow'))
  await settle()
  expect(open()).toHaveLength(1)
  expect([first.seen, second.seen]).toEqual([[0], [0]])
})

it('tells every window that the server stops, is gone, and is back, and one that is opened then', async () => {
  const [first, second] = [await openWindow(), await openWindow()]
  open()[0]!.send({ stopping: true })
  await settle()
  const late = await openWindow()
  expect([first.connections, second.connections, late.connections]).toEqual([['stopping'], ['stopping'], ['stopping']])
  const answer = globalThis.fetch
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
  open()[0]!.fail()
  await vi.advanceTimersByTimeAsync(4000)
  expect(windows.map(({ events }) => events.connection())).toEqual(['gone', 'gone', 'gone'])
  expect((await openWindow()).events.connection()).toBe('gone')
  // It is not the window with the stream that hangs.
  vi.stubGlobal('fetch', answer)
  await vi.advanceTimersByTimeAsync(5000)
  expect(windows.map(({ events }) => events.connection())).toEqual(['open', 'open', 'open', 'open'])
  expect(open()).toHaveLength(1)
})

it('says nothing over the channel but what the stream says and how it stands', async () => {
  await openWindow()
  await openWindow()
  says()
  open()[0]!.send({ changed: 'session' })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(new Set(said.flatMap((word) => Object.keys(word as object)))).toEqual(new Set(['ask', 'standing', 'isNew', 'message']))
  expect(JSON.stringify(said)).not.toContain('T1')
  expect(said).toContainEqual({ message: { changed: 'session' } })
})

it.each<[string, (own: Win) => Browser]>([
  ['has no locks', () => ({ locks: undefined, openChannel: undefined })],
  ['refuses them', (own) => ({ ...browserOf(own), locks: { request: () => Promise.reject(new DOMException('no', 'SecurityError')) } as unknown as Browser['locks'] })],
])('has a stream in each window when the browser %s', async (_what, browser) => {
  await openWindow(browser)
  await openWindow(browser)
  says()
  await settle()
  expect(open()).toHaveLength(2)
  expect(windows.map(({ seen }) => seen)).toEqual([[0], [0]])
  expect(asked.filter(({ path }) => path === '/api/events')).toHaveLength(2)
})
