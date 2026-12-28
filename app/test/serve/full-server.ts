import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { afterEach, expect } from 'vitest'
import { serve } from '../../src/commands/serve.js'
import type { FileInfo, JobEvent, JobInfo, RunDetail, RunRequest, StreamMessage } from '../../src/serve/api-types.js'
import { startServe, type ServeHandle } from '../../src/serve/server.js'
import { loadSecret, localCall } from '../../src/serve/session.js'
import { samplePo } from '../integration/helpers.js'
import { own, send, type Reply } from './helpers.js'
import { EXPORT, trackRun, useRuns } from './real-runs.js'

export { EXPORT, heldAgent, isGone, posix, signal, TIMEOUT_MS, trackRun } from './real-runs.js'

// The web interface with nothing between its parts faked, for a test that goes
// the whole way once: the server as the command starts it, the job manager, and
// the command line as its child, which asks an agent. Only the agent is a
// stand-in. e2e.test.ts is the example.
//
//   useFullServer()                 in the file, once: the settings, the
//                                   glossary, the agent, and the cleaning up
//   const server = await startServer()
//   const page = await openPage(server)      what the page has: its token
//   const file = await page.upload()
//   const job = await page.start({ kind: 'review', fileId: file.id })
//   const stream = follow(page, job.id)
//   await stream.until('exit')               the end of a job, not `done`
//   await isGone(job.pid)                    nothing of the run is left
//
// Start a run only with page.start, which notes its processes, so that a test
// that fails does not leave them, or note them with trackRun. Skip where
// !posix: the agent is a script that starts by its first line, and a run is
// looked for as a group. Give each test TIMEOUT_MS.

// Less than TIMEOUT_MS, so what a test waited for is in its failure.
const EVENT_TIMEOUT_MS = 30_000

export interface Server {
  port: number
  /** As Ctrl+C does. Resolves with the exit code of the command. */
  stop(): Promise<number>
  err: string[]
}

const servers: Server[] = []

/** Registers what every test needs before and after it. Call it at the top of the file. */
export function useFullServer(): void {
  useRuns()
  afterEach(async () => {
    for (const server of servers.splice(0)) await server.stop()
  })
}

/** Runs `polyglots serve` in this process, on a port that the system chooses. */
export async function startServer(): Promise<Server> {
  const err: string[] = []
  let stop!: () => void
  const untilStopped = new Promise<void>((resolve) => (stop = resolve))
  let up!: (handle: ServeHandle) => void
  const started = new Promise<ServeHandle>((resolve) => (up = resolve))
  const ended = serve(
    { port: 0 },
    {
      // Nobody can be on port 0, and a look at it finds an error.
      probe: async () => 'free',
      start: async (opts) => {
        // The one thing that a page asks the network for by being opened. No
        // process of its own does it, so it is answered here.
        const handle = await startServe({ ...opts, services: { ...opts.services, newerVersion: async () => undefined } })
        up(handle)
        return handle
      },
      openBrowser: async () => false,
      out: () => {},
      err: (line) => void err.push(line),
      untilStopped: () => untilStopped,
    },
  )
  const { port } = await Promise.race([started, ended.then((code) => Promise.reject(new Error(`serve ended with ${code}: ${err.join()}`)))])
  const server: Server = { port, err, stop: () => (stop(), ended) }
  servers.push(server)
  return server
}

/** The token of a page: a code, asked for as a second polyglots does, and exchanged for it. */
async function signIn({ port }: Server): Promise<string> {
  const { code } = (await localCall(port, loadSecret(), 'POST', '/api/session/code')) as { code: string }
  const res = await send(port, '/api/session', { method: 'POST', headers: own(port), body: JSON.stringify({ code }) })
  expect(res.status).toBe(200)
  return (JSON.parse(res.body) as { token: string }).token
}

/** The status alone, without the body: an event stream that is let in has no end. */
export const statusOf = (port: number, path: string, opts: { method?: string; headers: Record<string, string>; body?: string | Buffer }): Promise<number> =>
  new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: opts.method ?? 'GET', headers: opts.headers, agent: false }, (res) => {
      resolve(res.statusCode ?? 0)
      req.destroy()
    })
    req.on('error', reject)
    req.end(opts.body)
  })

export const session = (token: string) => ({ 'x-polyglots-session': token })

/** What the page has: the server and its token. */
export async function openPage(server: Server) {
  const { port } = server
  const token = await signIn(server)
  const answer = async <T>(asked: Promise<Reply>): Promise<T> => {
    const res = await asked
    expect(res.status, res.body).toBe(200)
    return JSON.parse(res.body) as T
  }
  const raw = (path: string) => send(port, path, { headers: session(token) })
  const post = <T>(path: string, body: unknown): Promise<T> =>
    answer<T>(send(port, path, { method: 'POST', headers: { ...own(port), ...session(token) }, body: JSON.stringify(body) }))
  return {
    port,
    token,
    raw,
    get: <T>(path: string) => answer<T>(raw(path)),
    /** Sends the sample file, under the name that GlotPress gives an export. */
    upload: () =>
      answer<FileInfo>(
        send(port, `/api/files?name=${EXPORT}`, {
          method: 'POST',
          headers: { ...own(port), ...session(token), 'content-type': 'application/octet-stream' },
          body: readFileSync(samplePo),
        }),
      ),
    /** Starts a run. The answer has the process that leads the group. */
    start: async (request: RunRequest) => {
      const job = await post<JobInfo>('/api/runs', request)
      trackRun(job.pid)
      return job
    },
  }
}

export type Page = Awaited<ReturnType<typeof openPage>>

/** Follows a job as the page does: the stream says that there is something new, and what it is is asked for by the last number. */
export function follow(page: Page, job: string, after?: number) {
  const events: JobEvent[] = []
  const looks = new Set<() => void>()
  let end = false
  const look = (): void => looks.forEach((one) => one())
  let asking = Promise.resolve()
  let isAsking = false
  let isAskedAgain = false
  async function askAll(): Promise<void> {
    while (isAskedAgain) {
      isAskedAgain = false
      const last = events.at(-1)?.seq ?? after
      const detail = await page.get<RunDetail>(`/api/runs/${job}${last === undefined ? '' : `?after=${last}`}`)
      events.push(...detail.events)
      if (detail.more) isAskedAgain = true
      look()
    }
    // In the same turn as the last look at isAskedAgain, or a word that comes between is lost.
    isAsking = false
  }
  const ask = (): void => {
    isAskedAgain = true
    if (isAsking) return
    isAsking = true
    // A server that closes answers nothing more, and the stream says that.
    asking = askAll().catch(() => {})
  }
  const over = (): void => void asking.then(() => ((end = true), look()))
  const req = request({ host: '127.0.0.1', port: page.port, path: '/api/events', headers: session(page.token), agent: false }, (res) => {
    let rest = ''
    res.setEncoding('utf8')
    // Those of before, now that none after them can be missed.
    ask()
    res.on('data', (chunk: string) => {
      const blocks = (rest + chunk).split('\n\n')
      rest = blocks.pop()!
      const said = blocks.filter((block) => block.startsWith('data: ')).map((block) => JSON.parse(block.slice('data: '.length)) as StreamMessage)
      if (said.some((message) => 'job' in message && message.job === job)) ask()
    })
    // The server drops the connection when it closes.
    res.on('error', () => {})
    res.on('close', over)
  })
  req.on('error', over)
  req.end()

  /** What find gives, once it gives something. Asked again after each event, and rejects when find throws or the time is up. */
  function waitFor<T>(what: string, find: () => T | undefined): Promise<T> {
    return new Promise((resolve, reject) => {
      const settle = (act: () => void): void => {
        looks.delete(one)
        clearTimeout(timer)
        act()
      }
      const one = (): void => {
        try {
          const found = find()
          if (found !== undefined) settle(() => resolve(found))
        } catch (err) {
          settle(() => reject(err as Error))
        }
      }
      const timer = setTimeout(() => {
        settle(() => reject(new Error(`waited ${EVENT_TIMEOUT_MS / 1000} s for ${what}, with these events: ${JSON.stringify(events)}`)))
      }, EVENT_TIMEOUT_MS)
      looks.add(one)
      one()
    })
  }

  return {
    events,
    /** Resolves when the connection has ended. */
    ended: () => waitFor('the end of the stream', () => end || undefined),
    /** The first event of this type, once it is there. */
    until: (type: string) =>
      waitFor(type, () => {
        const found = events.find(({ event }) => event.type === type)
        if (!found && end) throw new Error(`the stream ended before ${type}: ${JSON.stringify(events)}`)
        return found?.event
      }),
    close: () => void req.destroy(),
  }
}
