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
/** Another script of this origin, or a page of another version, says this. */
const forge = async (data: unknown): Promise<void> => {
  for (const channel of [...channels]) channel.window.does(() => channel.onmessage?.({ data } as MessageEvent))
  await settle()
}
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
  for (const { stops, session } of windows) {
    stops.forEach((stop) => stop())
    session.end()
  }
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

// The holder waits longer and longer between its tries, and its last one was
// before the server came back.
it('does not tell a window that is opened after a restart that nothing runs', async () => {
  await openWindow()
  const answer = globalThis.fetch
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
  open()[0]!.end()
  await vi.advanceTimersByTimeAsync(8500)
  expect(windows[0]!.events.connection()).toBe('gone')
  vi.stubGlobal('fetch', answer)
  says()
  const late = await openWindow()
  expect(late.connections).toEqual([])
  expect([late.seen, windows[0]!.events.connection()]).toEqual([[0], 'open'])
  expect(open()).toHaveLength(1)
})

// The words of the next holder reach it before the loss of the lock does, and
// it passes them over, since it still takes itself for the holder.
it('asks for everything again when it wakes and has lost the stream, in whichever order it hears of it', async () => {
  const [first, second] = [await openWindow(), await openWindow()]
  first.hangs = true
  const loss = held!
  let lose = (): void => {}
  const lost = loss.lost
  loss.lost = (err) => void (lose = () => lost(err))
  await vi.advanceTimersByTimeAsync(5000)
  open().at(-1)!.send({ changed: 'jobs' })
  says()
  await settle()
  expect(second.seen).toEqual([0])
  first.jobs.mockClear()
  first.wakes()
  await settle()
  first.jobs.mockClear()
  lose()
  await settle()
  expect(first.jobs).toHaveBeenCalled()
  expect(first.seen).toEqual([0])
  expect(open()).toHaveLength(1)
})

// Two holders one after the other, and the first had no time to say anything:
// to the others the stream was open all the while.
it('asks for everything again at each stream that opens, also when none was seen to end', async () => {
  await openWindow()
  const second = await openWindow()
  second.jobs.mockClear()
  await forge({ standing: { isOpen: true, connection: 'open' } })
  expect(second.jobs).not.toHaveBeenCalled()
  await forge({ standing: { isOpen: true, connection: 'open' }, isNew: true })
  expect(second.jobs).toHaveBeenCalledTimes(1)
})

it.each<{ word: unknown }>([
  null, 7, 'ask', [], {},
  { standing: null }, { standing: { isOpen: 'yes', connection: 'open' } }, { standing: { isOpen: true, connection: 'bogus' } }, { standing: { isOpen: false } },
  { message: null }, { message: { changed: 'bogus' } }, { message: { changed: 'constructor' } }, { message: { stopping: 'x' } },
  { message: { job: 7, seq: 1 } }, { message: { job: 'a' } }, { message: { job: 'a', seq: '1' } }, { message: { job: 'a', seq: 1.5 } }, { message: { job: 'a', seq: -1 } }, { message: { job: 'a', seq: 2 ** 60 } },
].map((word) => ({ word })))('passes over $word on the channel', async ({ word }) => {
  const [first, second] = [await openWindow(), await openWindow()]
  const count = asked.length
  first.jobs.mockClear()
  second.jobs.mockClear()
  await forge(word)
  expect([asked.length, first.jobs.mock.calls.length, second.jobs.mock.calls.length]).toEqual([count, 0, 0])
  expect([first.connections, second.connections]).toEqual([[], []])
  says()
  await settle()
  expect([first.seen, second.seen]).toEqual([[0], [0]])
})

// A number is all that is taken from another window. The event itself comes
// from the server, so nobody can put one in its place.
it.each([0, 1, 40])('shows no event that only the channel has, with the number %i', async (seq) => {
  const [first, second] = [await openWindow(), await openWindow()]
  says()
  await settle()
  const events: unknown[] = []
  second.stops.push(second.events.watchJob('a', ({ event }) => events.push(event)))
  await settle()
  await forge({ message: { job: 'a', seq, event: { type: 'done', t: 0, forged: true } } })
  says()
  says()
  await settle()
  expect([first.seen, second.seen]).toEqual([[0, 1, 2], [0, 1, 2]])
  expect(events).toEqual(run.map(({ event }) => event))
})

it('lets go before the browser freezes the window, and takes part again after', async () => {
  await openWindow()
  document.dispatchEvent(new Event('freeze'))
  await settle()
  expect([open().length, held]).toEqual([0, undefined])
  document.dispatchEvent(new Event('resume'))
  await settle()
  expect(open()).toHaveLength(1)
})

it('leaves nothing behind when nobody listens any more: no channel and no timer', async () => {
  const [first, second] = [await openWindow(), await openWindow()]
  for (const own of [first, second]) for (const stop of own.stops) stop()
  await settle()
  expect(channels.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

it('says nothing over the channel but what the stream says and how it stands', async () => {
  await openWindow()
  await openWindow()
  says()
  open()[0]!.send({ changed: 'session' })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(new Set(said.flatMap((word) => Object.keys(word as object)))).toEqual(new Set(['ask', 'standing', 'isNew', 'message']))
  expect(JSON.stringify(said)).not.toContain('T1')
  // No event itself, which can have a string of a catalogue in it.
  expect(said).toContainEqual({ message: { job: 'a', seq: 0 } })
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
