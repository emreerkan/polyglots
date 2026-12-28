// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEvents, type Events } from '../../../web/lib/events.js'
import { createSession, TOKEN_KEY, type Session } from '../../../web/lib/session.js'
import { json, openStream, otherTabStores, serve, type Asked } from '../helpers.js'

let session: Session
let events: Events
let streams: ReturnType<typeof openStream>[]
let asked: Asked[]

const stream = ({ signal }: Asked) => {
  const next = openStream(signal)
  streams.push(next)
  return next.response
}
const of = (seq: number) => ({ job: 'a', seq, event: { type: 'batch-start', t: seq } })
// What was asked for, once what is under way is done.
const settle = () => vi.advanceTimersByTimeAsync(0)
const paths = () => asked.map((a) => a.path)

beforeEach(async () => {
  vi.useFakeTimers()
  localStorage.setItem(TOKEN_KEY, 'T1')
  history.replaceState(null, '', '/')
  session = createSession()
  await session.start()
  events = createEvents(session)
  streams = []
  asked = serve(stream)
})

afterEach(() => {
  session.end()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('watchJob', () => {
  it('gives the events of the job in order, from the first, asked for with the token in the header', async () => {
    const seen: number[] = []
    const stop = events.watchJob('a', ({ seq }) => seen.push(seq))
    await settle()
    expect(paths()).toEqual(['/api/events?job=a'])
    expect(asked[0]!.headers.get('x-polyglots-session')).toBe('T1')
    streams[0]!.raw(': polyglots\n\n')
    streams[0]!.send(of(0))
    streams[0]!.send(of(1))
    await settle()
    expect(seen).toEqual([0, 1])
    stop()
  })

  it('starts after the events the screen has already', async () => {
    const seen: number[] = []
    const stop = events.watchJob('a b', ({ seq }) => seen.push(seq), { after: 4 })
    await settle()
    expect(paths()).toEqual(['/api/events?job=a+b&after=4'])
    streams[0]!.send({ ...of(4), job: 'a b' })
    streams[0]!.send({ ...of(5), job: 'a b' })
    await settle()
    expect(seen).toEqual([5])
    stop()
  })

  // The network cuts where it likes: in a line, in a letter.
  it('reads a message that comes in pieces', async () => {
    const seen: unknown[] = []
    const stop = events.watchJob('a', ({ event }) => seen.push(event.text))
    await settle()
    const bytes = new TextEncoder().encode(`data: ${JSON.stringify({ job: 'a', seq: 0, event: { type: 'x', t: 0, text: 'Şöyle\n\n"böyle"' } })}\n\n`)
    for (const byte of bytes) streams[0]!.bytes(Uint8Array.of(byte))
    await settle()
    expect(seen).toEqual(['Şöyle\n\n"böyle"'])
    stop()
  })

  it.each(['end', 'fail'] as const)('asks again after a break (%s) with the last number, and gives nothing twice', async (how) => {
    const seen: number[] = []
    const stop = events.watchJob('a', ({ seq }) => seen.push(seq))
    await settle()
    streams[0]!.send(of(0))
    streams[0]!.send(of(1))
    await settle()
    streams[0]![how]()
    await vi.advanceTimersByTimeAsync(1000)
    expect(paths()).toEqual(['/api/events?job=a', '/api/events?job=a&after=1'])
    streams[1]!.send(of(1))
    streams[1]!.send(of(2))
    await settle()
    expect(seen).toEqual([0, 1, 2])
    stop()
  })

  it('waits 1, 2, 5 and then always 5 seconds while the server is gone, and starts over once it was there', async () => {
    asked = serve(() => Promise.reject(new TypeError('Failed to fetch')))
    const stop = events.watchJob('a', () => {})
    await settle()
    const counts: number[] = []
    for (const wait of [999, 1, 1999, 1, 4999, 1, 4999, 1]) {
      await vi.advanceTimersByTimeAsync(wait)
      counts.push(asked.length)
    }
    expect(counts).toEqual([1, 2, 2, 3, 3, 4, 4, 5])
    asked = serve(stream)
    await vi.advanceTimersByTimeAsync(5000)
    expect(asked).toHaveLength(1)
    streams[0]!.end()
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked).toHaveLength(2)
    stop()
  })

  it('stops for good: the stream is let go, and a wait does not end in a request', async () => {
    const seen = vi.fn()
    const stop = events.watchJob('a', seen)
    await settle()
    streams[0]!.send(of(0))
    stop()
    await vi.advanceTimersByTimeAsync(20_000)
    expect([seen.mock.calls.length, streams[0]!.closed(), asked.length]).toEqual([0, true, 1])

    asked = serve(() => Promise.reject(new TypeError('gone')))
    const stopWaiting = events.watchJob('a', seen)
    await settle()
    stopWaiting()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(asked).toHaveLength(1)
  })

  it('gives up on a job the server does not know, and says why', async () => {
    asked = serve(() => json({ message: 'There is no such run.' }, 404))
    const refused = vi.fn()
    events.watchJob('a', () => {}, { onRefused: refused })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(asked).toHaveLength(1)
    expect(refused).toHaveBeenCalledTimes(1)
    expect(refused.mock.calls[0]![0]).toMatchObject({ status: 404, message: 'There is no such run.' })
  })

  it('waits for the next token when its own is refused, and goes on from the last number', async () => {
    const seen: number[] = []
    const stop = events.watchJob('a', ({ seq }) => seen.push(seq))
    await settle()
    streams[0]!.send(of(0))
    await settle()
    asked = serve(({ path }) => (path === '/api/session/request' ? json({ opened: true }) : json({ message: 'Open it' }, 401)))
    streams[0]!.end()
    await vi.advanceTimersByTimeAsync(30_000)
    // The window goes on asking for a sign-in, and for nothing else.
    expect([...new Set(paths())]).toEqual(['/api/events?job=a&after=0', '/api/session/request'])
    asked = serve(stream)
    otherTabStores(TOKEN_KEY, 'T2')
    await settle()
    expect(asked.map((a) => [a.path, a.headers.get('x-polyglots-session')])).toEqual([['/api/events?job=a&after=0', 'T2']])
    stop()
  })

  // One mistake in a screen must not end the stream, nor pass for a lost server.
  it('goes on when a listener throws, and reports it', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    const seen: number[] = []
    const stop = events.watchJob('a', ({ seq }) => {
      seen.push(seq)
      if (seq === 0) throw new Error('a mistake')
    })
    await settle()
    streams[0]!.send(of(0))
    streams[0]!.send(of(1))
    await vi.advanceTimersByTimeAsync(5000)
    expect([seen, asked.length, report.mock.calls.length]).toEqual([[0, 1], 1, 1])
    report.mockRestore()
    stop()
  })
})

describe('a message that cannot be read', () => {
  it('is passed over and told of once, without what is in it', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    const seen: number[] = []
    const stop = events.watchJob('a', ({ seq }) => seen.push(seq))
    await settle()
    for (const text of ['{"job":"a","seq":0,"text":"Sepete ekle', 'null', '7']) streams[0]!.raw(`data: ${text}\n\n`)
    streams[0]!.send(of(1))
    await vi.advanceTimersByTimeAsync(10_000)
    expect([seen, asked.length, report.mock.calls.length]).toEqual([[1], 1, 1])
    expect(String(report.mock.calls[0])).not.toContain('Sepete')
    report.mockRestore()
    stop()
  })
})

describe('onChanged', () => {
  it('tells each listener of its own kind, over one stream', async () => {
    const [setup, jobs, more] = [vi.fn(), vi.fn(), vi.fn()]
    const stops = [events.onChanged('setup', setup), events.onChanged('jobs', jobs), events.onChanged('jobs', more)]
    await settle()
    expect(paths()).toEqual(['/api/events'])
    for (const f of [setup, jobs, more]) f.mockClear()
    streams[0]!.send({ changed: 'jobs' })
    streams[0]!.send(of(3))
    await settle()
    expect([setup, jobs, more].map((f) => f.mock.calls.length)).toEqual([0, 1, 1])
    stops[1]!()
    streams[0]!.send({ changed: 'jobs' })
    await settle()
    expect([jobs, more].map((f) => f.mock.calls.length)).toEqual([1, 2])
    stops[0]!()
    expect(streams[0]!.closed()).toBe(false)
    stops[2]!()
    await settle()
    expect(streams[0]!.closed()).toBe(true)
  })

  // Notices are not numbered, so one that fell into a gap is gone. Each new
  // connection counts as a change of everything.
  it('tells every listener when a stream is there, the first time and after a break', async () => {
    const jobs = vi.fn()
    const stop = events.onChanged('jobs', jobs)
    expect(jobs).not.toHaveBeenCalled()
    await settle()
    expect(jobs).toHaveBeenCalledTimes(1)
    streams[0]!.end()
    await vi.advanceTimersByTimeAsync(1000)
    expect(jobs).toHaveBeenCalledTimes(2)
    stop()
  })

  it('goes on after a refusal of its stream, with the same waits', async () => {
    asked = serve(() => json({ message: 'no' }, 403))
    const jobs = vi.fn()
    const stop = events.onChanged('jobs', jobs)
    await vi.advanceTimersByTimeAsync(3000)
    expect(asked).toHaveLength(3)
    asked = serve(stream)
    await vi.advanceTimersByTimeAsync(5000)
    expect(jobs).toHaveBeenCalledTimes(1)
    stop()
  })

  // A browser keeps six connections to a server for all its tabs together, and
  // a stream holds one for as long as it is open.
  it('uses the stream of a watched job, and none of its own beside it', async () => {
    const jobs = vi.fn()
    const stopNotices = events.onChanged('jobs', jobs)
    await settle()
    expect(events.isListening()).toBe(true)
    jobs.mockClear()
    const stopJob = events.watchJob('a', () => {})
    // The old one goes on until the new one is there and a moment longer, for
    // what is still on its way in it.
    expect(streams.map((s) => s.closed())).toEqual([false])
    await settle()
    expect(events.isListening()).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(streams.map((s) => s.closed())).toEqual([true, false])
    // Nothing was missed, so nobody has to ask again.
    expect(jobs).not.toHaveBeenCalled()
    streams[1]!.send({ changed: 'jobs' })
    await settle()
    expect(jobs).toHaveBeenCalledTimes(1)
    stopJob()
    await settle()
    streams[1]!.send({ changed: 'jobs' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(jobs).toHaveBeenCalledTimes(2)
    expect(paths()).toEqual(['/api/events', '/api/events?job=a', '/api/events'])
    expect(streams.map((s) => s.closed())).toEqual([true, true, false])
    stopNotices()
  })

  it('goes back to the general stream when a run is left at once', async () => {
    const jobs = vi.fn()
    const stops = [events.onChanged('jobs', jobs)]
    await settle()
    const leave = events.watchJob('a', () => {})
    await settle()
    leave()
    await vi.advanceTimersByTimeAsync(5000)
    jobs.mockClear()
    const open = streams.filter((s) => !s.closed())
    expect(open).toHaveLength(1)
    open[0]!.send({ changed: 'jobs' })
    await settle()
    expect(jobs).toHaveBeenCalledTimes(1)
    stops.forEach((stop) => stop())
    await settle()
    expect(streams.filter((s) => !s.closed())).toHaveLength(0)
  })

  it('says a notice once while two jobs are watched', async () => {
    const stops = [events.watchJob('a', () => {}), events.watchJob('b', () => {})]
    const jobs = vi.fn()
    stops.push(events.onChanged('jobs', jobs))
    await settle()
    jobs.mockClear()
    for (const s of streams) s.send({ changed: 'jobs' })
    await settle()
    expect(jobs).toHaveBeenCalledTimes(1)
    stops.forEach((stop) => stop())
  })
})

describe('whether there is a server', () => {
  it('is said when it stops, when nobody answers, and when it is back', async () => {
    const seen: string[] = []
    const stops = [events.onChanged('jobs', () => {}), events.onConnection(() => seen.push(events.connection()))]
    // Not known yet, which is no reason to alarm anybody.
    expect(events.connection()).toBe('open')
    await settle()
    streams[0]!.send({ stopping: true })
    await settle()
    expect(seen).toEqual(['stopping'])
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch') })
    streams[0]!.fail()
    await vi.advanceTimersByTimeAsync(1000)
    expect(seen).toEqual(['stopping', 'gone'])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(seen).toEqual(['stopping', 'gone'])
    serve(stream)
    await vi.advanceTimersByTimeAsync(5000)
    expect(seen).toEqual(['stopping', 'gone', 'open'])
    stops.forEach((stop) => stop())
  })

  // A computer that slept, or a page that was cut off for not reading.
  it('is not doubted for a connection that is lost and there again', async () => {
    const seen: string[] = []
    const stops = [events.onChanged('jobs', () => {}), events.onConnection(() => seen.push(events.connection()))]
    await settle()
    streams[0]!.fail()
    await vi.advanceTimersByTimeAsync(1000)
    expect(streams).toHaveLength(2)
    expect(seen).toEqual([])
    stops.forEach((stop) => stop())
  })

  it('is there when it refuses, as one that has started anew does', async () => {
    const stops = [events.onChanged('jobs', () => {})]
    await settle()
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch') })
    streams[0]!.end()
    await vi.advanceTimersByTimeAsync(1000)
    expect(events.connection()).toBe('gone')
    serve(({ path }) => (path.startsWith('/api/events') ? json({ message: 'Who is this?' }, 401) : json({}, 404)))
    await vi.advanceTimersByTimeAsync(5000)
    expect(events.connection()).toBe('open')
    stops.forEach((stop) => stop())
  })

  // Windows that share the stream of one of them hear of it from that one.
  it('can be heard from another window', () => {
    const seen: string[] = []
    const stop = events.onConnection(() => seen.push(events.connection()))
    events.hearStopping()
    events.hearConnection('gone')
    events.hearConnection('gone')
    events.hearConnection('open')
    expect(seen).toEqual(['stopping', 'gone', 'open'])
    stop()
  })
})
