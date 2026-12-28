// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEvents, type Events } from '../../../web/lib/events.js'
import { createSession, TOKEN_KEY, type Session } from '../../../web/lib/session.js'
import { json, openStream, otherTabStores, serve, type Asked } from '../helpers.js'

let session: Session
let events: Events
let streams: ReturnType<typeof openStream>[]
let asked: Asked[]
/** What each run has said so far, as the server keeps it. */
let said: Record<string, Array<{ seq: number; event: Record<string, unknown> }>>

const eventOf = (seq: number) => ({ seq, event: { type: 'batch-start', t: seq } as Record<string, unknown> })
const answer = ({ path, signal }: Asked) => {
  const { pathname, searchParams } = new URL(path, 'http://127.0.0.1')
  if (pathname === '/api/events') {
    const next = openStream(signal)
    streams.push(next)
    return next.response
  }
  const run = said[decodeURIComponent(pathname.replace('/api/runs/', ''))]
  if (run === undefined) return json({ message: 'No such run.' }, 404)
  const after = Number(searchParams.get('after') ?? -1)
  const page = run.filter(({ seq }) => seq > after).slice(0, PAGE)
  return json({ job: {}, events: page, more: page.length === PAGE })
}
const PAGE = 3
/** The run says so many things, which the stream does not bring. */
const saidUnheard = (id: string, upTo: number) => void (said[id] = Array.from({ length: upTo + 1 }, (_, seq) => eventOf(seq)))
/** The run says one thing more, and the last stream has it. */
const says = (seq: number, id = 'a', event = eventOf(seq).event) => {
  ;(said[id] ??= []).push({ seq, event })
  streams.at(-1)!.send({ job: id, seq, event })
}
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
  said = { a: [] }
  asked = serve(answer)
})

afterEach(() => {
  session.end()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('watchJob', () => {
  it('gives the events of the job in order, from the first, asked for with the token in the header', async () => {
    saidUnheard('a', 4)
    const seen: number[] = []
    const stop = events.watchJob('a', ({ seq }) => seen.push(seq))
    await settle()
    expect(paths()).toEqual(['/api/events', '/api/runs/a', '/api/runs/a?after=2'])
    expect(asked[0]!.headers.get('x-polyglots-session')).toBe('T1')
    expect(seen).toEqual([0, 1, 2, 3, 4])
    says(5)
    streams[0]!.send({ job: 'b', ...eventOf(6) })
    says(6)
    await settle()
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(asked).toHaveLength(3)
    stop()
  })

  it('starts after the events the screen has already', async () => {
    saidUnheard('a b', 4)
    const seen: number[] = []
    const stop = events.watchJob('a b', ({ seq }) => seen.push(seq), { after: 4 })
    await settle()
    expect(paths()).toEqual(['/api/events', '/api/runs/a%20b?after=4'])
    streams[0]!.send({ job: 'a b', ...eventOf(4) })
    says(5, 'a b')
    await settle()
    expect(seen).toEqual([5])
    stop()
  })

  it('needs no stream of its own for a second run', async () => {
    said.b = []
    const seen: string[] = []
    const stops = ['a', 'b'].map((id) => events.watchJob(id, ({ seq }) => seen.push(`${id}${seq}`)))
    await settle()
    says(0, 'a')
    says(0, 'b')
    await settle()
    expect(seen).toEqual(['a0', 'b0'])
    expect(streams).toHaveLength(1)
    stops.forEach((stop) => stop())
    expect(streams[0]!.closed()).toBe(true)
  })

  // The stream goes on while the older events are asked for.
  it('keeps what comes before the answer does, and gives it in its place', async () => {
    saidUnheard('a', 1)
    let release = (): void => {}
    asked = serve(async (one) => {
      const given = answer(one)
      if (one.path.startsWith('/api/runs/')) await new Promise<void>((resolve) => (release = resolve))
      return given
    })
    const seen: number[] = []
    const stop = events.watchJob('a', ({ seq }) => seen.push(seq))
    await settle()
    says(2)
    says(3)
    await settle()
    expect(seen).toEqual([])
    release()
    await settle()
    expect(seen).toEqual([0, 1, 2, 3])
    stop()
  })

  it('asks for what is missing when one does not follow on the last', async () => {
    const seen: number[] = []
    const stop = events.watchJob('a', ({ seq }) => seen.push(seq))
    await settle()
    says(0)
    said.a!.push(eventOf(1), eventOf(2))
    says(3)
    await settle()
    expect(seen).toEqual([0, 1, 2, 3])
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
    says(0)
    says(1)
    await settle()
    streams[0]![how]()
    said.a!.push(eventOf(2))
    asked.length = 0
    await vi.advanceTimersByTimeAsync(1000)
    expect(paths()).toEqual(['/api/events', '/api/runs/a?after=1'])
    streams[1]!.send({ job: 'a', ...eventOf(2) })
    says(3)
    await settle()
    expect(seen).toEqual([0, 1, 2, 3])
    stop()
  })

  // Else the answer to the older question would pass for all there is.
  it('asks once more when the stream breaks while it is asking', async () => {
    saidUnheard('a', 0)
    let release = (): void => {}
    asked = serve(async (one) => {
      const given = answer(one)
      if (one.path === '/api/runs/a') await new Promise<void>((resolve) => (release = resolve))
      return given
    })
    const seen: number[] = []
    const stop = events.watchJob('a', ({ seq }) => seen.push(seq))
    await settle()
    says(1)
    streams[0]!.end()
    said.a!.push(eventOf(2))
    await vi.advanceTimersByTimeAsync(1000)
    says(3)
    release()
    await settle()
    expect(seen).toEqual([0, 1, 2, 3])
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
    asked = serve(answer)
    await vi.advanceTimersByTimeAsync(5000)
    expect(streams).toHaveLength(1)
    streams[0]!.end()
    await vi.advanceTimersByTimeAsync(1000)
    expect(streams).toHaveLength(2)
    stop()
  })

  it('asks for the events again when that fails and the stream does not', async () => {
    saidUnheard('a', 0)
    let failures = 2
    asked = serve((one) => (one.path === '/api/runs/a' && failures-- > 0 ? json({ message: 'Broken.' }, 500) : answer(one)))
    const seen: number[] = []
    const stop = events.watchJob('a', ({ seq }) => seen.push(seq))
    await vi.advanceTimersByTimeAsync(2999)
    expect(seen).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect([seen, streams.length]).toEqual([[0], 1])
    stop()
  })

  it('stops for good: the stream is let go, and a wait does not end in a request', async () => {
    const seen = vi.fn()
    const stop = events.watchJob('a', seen)
    await settle()
    says(0)
    stop()
    const count = asked.length
    await vi.advanceTimersByTimeAsync(20_000)
    expect([seen.mock.calls.length, streams[0]!.closed(), asked.length]).toEqual([0, true, count])

    asked = serve(() => Promise.reject(new TypeError('gone')))
    const stopWaiting = events.watchJob('a', seen)
    await settle()
    stopWaiting()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(asked).toHaveLength(1)
  })

  it('gives up on a job the server does not know, and says why', async () => {
    const refused = vi.fn()
    events.watchJob('nope', () => {}, { onRefused: refused })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(paths()).toEqual(['/api/events', '/api/runs/nope'])
    expect(refused).toHaveBeenCalledTimes(1)
    expect(refused.mock.calls[0]![0]).toMatchObject({ status: 404, message: 'No such run.' })
    expect(streams[0]!.closed()).toBe(true)
  })

  it('waits for the next token when its own is refused, and goes on from the last number', async () => {
    const seen: number[] = []
    const stop = events.watchJob('a', ({ seq }) => seen.push(seq))
    await settle()
    says(0)
    await settle()
    asked = serve(({ path }) => (path === '/api/session/request' ? json({ opened: true }) : json({ message: 'Open it' }, 401)))
    streams[0]!.end()
    await vi.advanceTimersByTimeAsync(30_000)
    // The window goes on asking for a sign-in, and for nothing else.
    expect([...new Set(paths())]).toEqual(['/api/events', '/api/session/request'])
    said.a!.push(eventOf(1))
    asked = serve(answer)
    otherTabStores(TOKEN_KEY, 'T2')
    await settle()
    expect(asked.map((a) => [a.path, a.headers.get('x-polyglots-session')])).toEqual([['/api/events', 'T2'], ['/api/runs/a?after=0', 'T2']])
    expect(seen).toEqual([0, 1])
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
    says(0)
    says(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect([seen, streams.length, report.mock.calls.length]).toEqual([[0, 1], 1, 1])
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
    says(0)
    await vi.advanceTimersByTimeAsync(10_000)
    expect([seen, streams.length, report.mock.calls.length]).toEqual([[0], 1, 1])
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
    streams[0]!.send({ job: 'a', ...eventOf(3) })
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
    asked = serve(answer)
    await vi.advanceTimersByTimeAsync(5000)
    expect(jobs).toHaveBeenCalledTimes(1)
    stop()
  })

  it('uses the stream of a watched job, and none beside it', async () => {
    const jobs = vi.fn()
    const stopNotices = events.onChanged('jobs', jobs)
    await settle()
    expect(events.isListening()).toBe(true)
    jobs.mockClear()
    const stops = [events.watchJob('a', () => {}), events.watchJob('a', () => {})]
    await settle()
    streams[0]!.send({ changed: 'jobs' })
    await settle()
    stops.forEach((stop) => stop())
    streams[0]!.send({ changed: 'jobs' })
    await settle()
    expect(jobs).toHaveBeenCalledTimes(2)
    expect(streams.map((s) => s.closed())).toEqual([false])
    stopNotices()
    expect(streams.map((s) => s.closed())).toEqual([true])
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
    serve(answer)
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
})
