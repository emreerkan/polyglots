import { mkdtempSync, rmSync } from 'node:fs'
import { get, type IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunDetail, StreamMessage } from '../../../src/serve/api-types.js'
import { createJobManager, type JobManager } from '../../../src/serve/jobs.js'
import { startServe } from '../../../src/serve/server.js'
import { routes } from '../../../src/serve/api/index.js'
import type { Services } from '../../../src/serve/services.js'
import { wait } from '../helpers.js'
import { fakeJobs, fakeServices, startApi, type Api, type FakeJobs } from '../services.js'

let api: Api
let jobs: FakeJobs
let services: Services
const cleanups: Array<() => void | Promise<void>> = []

beforeEach(async () => {
  jobs = fakeJobs()
  services = fakeServices({ jobs })
  api = await startApi(services)
  cleanups.push(() => api.server.close())
})
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean()
})

interface Stream {
  res: IncomingMessage
  got: StreamMessage[]
  seqs(): number[]
  close(): void
}

/** Opens the stream and reads it as the page does. */
function open(path = '/api/events', to = api): Promise<Stream> {
  return new Promise((done, reject) => {
    const req = get({ host: '127.0.0.1', port: to.port, path, headers: to.headers, agent: false }, (res) => {
      const got: StreamMessage[] = []
      let rest = ''
      const stream: Stream = {
        res,
        got,
        seqs: () => got.flatMap((m) => ('seq' in m ? [m.seq] : [])),
        close: () => req.destroy(),
      }
      res.setEncoding('utf8')
      res.on('error', () => {})
      res.on('data', (chunk: string) => {
        const parts = (rest + chunk).split('\n\n')
        rest = parts.pop()!
        for (const part of parts) if (part.startsWith('data: ')) got.push(JSON.parse(part.slice(6)) as StreamMessage)
        // The first thing sent says that it is connected.
        done(stream)
      })
      res.on('end', () => done(stream))
      cleanups.push(() => stream.close())
    })
    req.on('error', reject)
  })
}

const many = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'e', i }))

describe('GET /api/events', () => {
  it('says what went wrong without a path or a key', async () => {
    jobs.put({ id: 'a' })
    const stream = await open()
    jobs.emit('a', { type: 'error', message: "open '/srv/of jane/a.po' with Bearer abc123def456" })
    await vi.waitFor(() => expect(stream.got).toHaveLength(1))
    expect(stream.got[0]).toMatchObject({ event: { message: "open 'a.po' with Bearer [redacted]" } })
  })

  it('sends the new events of every job, and none of the old', async () => {
    jobs.put({ id: 'a' }, many(3))
    jobs.put({ id: 'b' })
    const stream = await open()
    expect(stream.res.headers).toMatchObject({ 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' })
    jobs.emit('a', { type: 'x', text: 'satır\n\nsonu' })
    jobs.emit('b', { type: 'y' })
    await vi.waitFor(() => expect(stream.got).toHaveLength(2))
    expect(stream.got).toEqual([
      { job: 'a', seq: 3, event: { t: 0, type: 'x', text: 'satır\n\nsonu' } },
      { job: 'b', seq: 0, event: { t: 0, type: 'y' } },
    ])
  })

  it('says that something changed: a job, the setup, the settings', async () => {
    jobs.put({ id: 'a' })
    const { got } = await open()
    // An end without an event.
    jobs.change('a', { state: 'lost', endedAt: 1 })
    services.changes.tell('setup')
    services.changes.tell('settings')
    await vi.waitFor(() => expect(got).toEqual([{ changed: 'jobs' }, { changed: 'setup' }, { changed: 'settings' }]))
  })

  it('says that a window asks to be signed in, and nothing of it', async () => {
    const stream = await open()
    services.sessions.requestSignIn('A'.repeat(43), 'Chrome')
    await vi.waitFor(() => expect(stream.got).toEqual([{ changed: 'session' }]))
    stream.close()
  })

  it('listens to nothing once the page has gone', async () => {
    jobs.put({ id: 'a' })
    const stream = await open()
    expect(jobs.listeners()).toBe(2)
    stream.close()
    await vi.waitFor(() => expect(jobs.listeners()).toBe(0))
    jobs.emit('a', { type: 'x' })
  })

  it('cuts off a page that does not read, so its events do not pile up', async () => {
    jobs.put({ id: 'a' })
    const stream = await open()
    stream.res.pause()
    const text = 'x'.repeat(1024 * 1024)
    await vi.waitFor(() => {
      jobs.emit('a', { type: 'x', text })
      expect(jobs.listeners()).toBe(0)
    }, { interval: 1 })
  })

  it('counts as an open page: the server stays while there is one', async () => {
    const { sessions } = services
    const server = await startServe({ port: 0, routes, services, sessions, assets: { index: Buffer.from(''), get: () => undefined }, idleMs: 150 })
    cleanups.push(() => server.close())
    let done = false
    void server.done.then(() => (done = true))
    const stream = await open('/api/events', { ...api, port: server.port })
    await wait(400)
    expect(done).toBe(false)
    stream.close()
    await vi.waitFor(() => expect(done).toBe(true))
  })
})

describe('GET /api/events, of a run that goes on', () => {
  // As web/lib/events.ts does it: the stream first, then what came before it.
  it('gives a page that comes back again and again every event once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'polyglots-events-'))
    const real: JobManager = createJobManager({
      dir,
      launch: { command: process.execPath, args: ['--import', import.meta.resolve('tsx'), resolve('test/fixtures/serve/job-child.ts')] },
    })
    const its = await startApi(fakeServices({ jobs: real }))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }), () => real.close(), () => its.server.close())
    const { id } = real.start('review', ['batches', '60', '15'], 'a.po')
    const seen: number[] = []
    let cuts = 0
    while (real.list()[0]!.endedAt === undefined || seen.length < real.events(id).length) {
      const stream = await open('/api/events', its)
      const after = seen.length === 0 ? '' : `?after=${seen.at(-1)}`
      seen.push(...((await its.get(`/api/runs/${id}${after}`)).value as RunDetail).events.map(({ seq }) => seq))
      await wait(120)
      seen.push(...stream.seqs().filter((seq) => seq > (seen.at(-1) ?? -1)))
      stream.close()
      cuts++
    }
    expect(cuts).toBeGreaterThan(4)
    expect(seen).toEqual(real.events(id).map((e) => e.seq))
    expect(seen).toHaveLength(124)
  })
})
