import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { serve } from '../../src/commands/serve.js'
import { saveConfig } from '../../src/config.js'
import { dbFile, serveJobsDir, visibleDir } from '../../src/paths.js'
import type { FileInfo, JobEvent, JobInfo, ReplyAnswer, RunDetail, RunInfo, StreamMessage } from '../../src/serve/api-types.js'
import { createTemplate } from '../../src/reply/templates.js'
import { startServe, type ServeHandle } from '../../src/serve/server.js'
import { loadSecret, localCall } from '../../src/serve/session.js'
import { openDb, replaceGlossary } from '../../src/storage/index.js'
import { fakeClaude, samplePo } from '../integration/helpers.js'
import { own, send, type Reply } from './helpers.js'

// The whole path once with nothing between the parts faked: the server as the
// command starts it, the job manager, and the command line as its child, which
// asks an agent. Only the agent is a stand-in. What each part does with odd
// input is for its own tests.

const TIMEOUT_MS = 50_000
// Less than that, so what a test waited for is in its failure.
const EVENT_TIMEOUT_MS = 30_000
// The agent is a script that starts by its first line, and the processes of a
// run are looked for and ended as a group. Windows has neither.
const posix = process.platform !== 'win32'
// As GlotPress calls the export, which is where the reply has the project from.
const EXPORT = 'wp-plugins-sample-forms-stable-tr.po'

interface Server {
  port: number
  /** As Ctrl+C does. Resolves with the exit code of the command. */
  stop(): Promise<number>
  err: string[]
}

const servers: Server[] = []
// The first process of each run. It leads a group, which has the command line,
// the agents and all that they start.
const groups = new Set<number>()

const signal = (group: number, name: NodeJS.Signals | 0): boolean => {
  try {
    return process.kill(-group, name)
  } catch {
    return false
  }
}

/** No process of the run is left. */
const isGone = (group: number) => vi.waitFor(() => expect(signal(group, 0)).toBe(false), { timeout: 10_000, interval: 50 })

beforeEach(() => {
  vi.stubEnv('POLYGLOTS_CLAUDE_BIN', fakeClaude)
  // The stand-in then finds what the rules suspected to be a problem, and has
  // a repair for it.
  vi.stubEnv('FAKE_CLAUDE_CONFIRM_HINTS', '1')
  saveConfig({ defaultLocale: 'tr', wporgUsername: 'reviewer' })
  const db = openDb(dbFile())
  // The file has "Ayarlar", so one of its strings breaks the glossary.
  replaceGlossary(db, 'tr', [{ locale: 'tr', sourceTerm: 'settings', translation: 'seçenekler', partOfSpeech: 'noun' }])
  db.close()
  createTemplate('tr', 'approved')
})

afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop()
  // Only after a failure: each test sees for itself that they are gone.
  for (const group of groups) signal(group, 'SIGKILL')
  groups.clear()
  vi.unstubAllEnvs()
})

/** Runs `polyglots serve` in this process, on a port that the system chooses. */
async function startServer(): Promise<Server> {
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
        const handle = await startServe(opts)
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
const statusOf = (port: number, path: string, opts: { method?: string; headers: Record<string, string>; body?: string | Buffer }): Promise<number> =>
  new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: opts.method ?? 'GET', headers: opts.headers, agent: false }, (res) => {
      resolve(res.statusCode ?? 0)
      req.destroy()
    })
    req.on('error', reject)
    req.end(opts.body)
  })

const session = (token: string) => ({ 'x-polyglots-session': token })

/** What the page has: the server and its token. */
async function openPage(server: Server) {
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
    upload: () =>
      answer<FileInfo>(
        send(port, `/api/files?name=${EXPORT}`, {
          method: 'POST',
          headers: { ...own(port), ...session(token), 'content-type': 'application/octet-stream' },
          body: readFileSync(samplePo),
        }),
      ),
    /** Starts the review of a file. The answer has the process that leads the group. */
    review: async (fileId: string) => {
      const job = await post<JobInfo>('/api/runs', { kind: 'review', fileId })
      groups.add(job.pid)
      return job
    },
  }
}

type Page = Awaited<ReturnType<typeof openPage>>

/** Reads the event stream of a job, the events after a number first. */
function follow(page: Page, job: string, after?: number) {
  const events: JobEvent[] = []
  const looks = new Set<() => void>()
  let end = false
  const look = (): void => looks.forEach((one) => one())
  const query = after === undefined ? '' : `&after=${after}`
  const req = request({ host: '127.0.0.1', port: page.port, path: `/api/events?job=${job}${query}`, headers: session(page.token), agent: false }, (res) => {
    let rest = ''
    res.setEncoding('utf8')
    res.on('data', (chunk: string) => {
      const blocks = (rest + chunk).split('\n\n')
      rest = blocks.pop()!
      for (const block of blocks) {
        if (!block.startsWith('data: ')) continue
        const message = JSON.parse(block.slice('data: '.length)) as StreamMessage
        if ('changed' in message) continue
        expect(message.job).toBe(job)
        events.push({ seq: message.seq, event: message.event })
      }
      look()
    })
    // The server drops the connection when it closes.
    res.on('error', () => {})
    res.on('close', () => ((end = true), look()))
  })
  req.on('error', () => ((end = true), look()))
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

const eventOf = <T>(events: JobEvent[], type: string) => events.find(({ event }) => event.type === type)?.event as T | undefined
const seqs = (events: JobEvent[]): number[] => events.map(({ seq }) => seq)
const upTo = (count: number): number[] => Array.from({ length: count }, (_, i) => i)

describe('the page', () => {
  it('comes with its script and its styles, at any address that is not a file', async () => {
    const { port } = await startServer()
    const get = (path: string) => send(port, path)
    const page = await get('/')
    expect(page).toMatchObject({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
    expect(page.body).toContain('<div id="root">')
    for (const [path, type] of [['/app.js', 'text/javascript'], ['/app.css', 'text/css']] as const) {
      expect(page.body).toContain(path)
      expect(await get(path)).toMatchObject({ status: 200, headers: { 'content-type': `${type}; charset=utf-8` } })
    }
    // A reload of a run's address, which only the page can read.
    expect(await get('/review/12')).toMatchObject({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: page.body })
  }, TIMEOUT_MS)
})

describe.skipIf(!posix)('a review, from the upload to the reply', () => {
  it('ends with its numbers, its strings, a file to take and a reply for the project', async () => {
    const server = await startServer()
    const page = await openPage(server)
    const file = await page.upload()
    expect(file.name).toBe(EXPORT)
    const started = await page.review(file.id)
    const stream = follow(page, started.id)
    // The end of a job. A `done` comes for each file.
    expect(await stream.until('exit')).toMatchObject({ code: 0 })
    stream.close()

    const { events } = stream
    expect(seqs(events)).toEqual(upTo(events.length))
    expect(eventOf(events, 'start')).toMatchObject({
      total: 12,
      reviewable: 6,
      project: 'Plugins - Sample Forms - Stable (latest release)',
      reviewer: 'claude',
    })
    const { entries } = eventOf<{ entries: unknown[] }>(events, 'entries')!
    expect(entries).toHaveLength(6)
    expect(entries).toContainEqual(expect.objectContaining({ msgid: 'Settings', outcome: 'repaired', was: 'Ayarlar', text: '[tr] onarildi' }))
    expect(entries).toContainEqual(expect.objectContaining({ msgid: 'Forms', outcome: 'approved', text: 'Formlar' }))
    expect(eventOf(events, 'done')).toMatchObject({ summary: { reviewed: 6, problems: 1, repaired: 1, approvable: 5, unreviewed: 0 } })

    const { job } = await page.get<RunDetail>(`/api/runs/${started.id}`)
    expect(job).toMatchObject({ state: 'done', title: EXPORT, files: [{ id: file.id, name: EXPORT }] })

    const results = await page.get<FileInfo[]>(`/api/runs/${job.id}/files`)
    expect(results.map(({ name }) => name)).toEqual([EXPORT.replace('.po', '-repaired.po')])
    const onDisk = readFileSync(join(visibleDir(), results[0]!.name), 'utf8')
    expect(onDisk).toContain('msgstr "[tr] onarildi"')
    expect((await page.raw(`/api/files/${results[0]!.id}`)).body).toBe(onDisk)
    // What was sent is as it was.
    expect(readFileSync(join(visibleDir(), EXPORT))).toEqual(readFileSync(samplePo))

    const { reply } = await page.get<ReplyAnswer>(`/api/runs/${job.id}/reply?requester=contributor`)
    expect(reply).toContain('Hello @contributor')
    expect(reply).toContain('https://translate.wordpress.org/projects/wp-plugins/sample-forms/stable/tr/default/')

    await isGone(started.pid)
    expect(server.err).toEqual([])
  }, TIMEOUT_MS)

  it('is for nobody but the page', async () => {
    const page = await openPage(await startServer())
    const elsewhere = await openPage(await startServer())
    const file = await page.upload()
    const { id, pid } = await page.review(file.id)
    const stream = follow(page, id)
    await stream.until('exit')
    stream.close()
    const [result] = await page.get<FileInfo[]>(`/api/runs/${id}/files`)

    const { port } = page
    const body = readFileSync(samplePo)
    const bytes = { ...own(port), 'content-type': 'application/octet-stream' }
    const reads = ['/api/files', `/api/files/${result!.id}`, '/api/runs', `/api/runs/${id}`, `/api/runs/${id}/files`, `/api/runs/${id}/reply`, `/api/events?job=${id}`]
    const writes = [
      { path: `/api/files?name=${EXPORT}`, headers: bytes, body },
      { path: '/api/runs', headers: own(port), body: JSON.stringify({ kind: 'review', fileId: file.id }) },
      { path: `/api/runs/${id}/control`, headers: own(port), body: JSON.stringify({ word: 'stop' }) },
    ]
    const statuses = async (headers: Record<string, string>, only: 'all' | 'reads' | 'writes' = 'all') => {
      const answers = [
        ...(only !== 'writes' ? reads.map((path) => statusOf(port, path, { headers })) : []),
        ...(only !== 'reads' ? writes.map((one) => statusOf(port, one.path, { method: 'POST', headers: { ...one.headers, ...headers }, body: one.body })) : []),
      ]
      return [...new Set(await Promise.all(answers))]
    }
    const signedIn = session(page.token)
    // The page itself is let in at the same addresses. Without this, a route
    // that has another name by now would pass for one that is refused.
    expect(await statuses(signedIn, 'reads')).toEqual([200])
    const control = writes.at(-1)!
    expect(await statusOf(port, control.path, { method: 'POST', headers: { ...control.headers, ...signedIn }, body: control.body })).toBe(200)

    expect(await statuses({})).toEqual([401])
    expect(await statuses(session(elsewhere.token))).toEqual([401])
    expect(await statuses({ ...signedIn, host: 'polyglots.example' })).toEqual([421])
    expect(await statuses({ ...signedIn, origin: 'https://polyglots.example' }, 'writes')).toEqual([403])
    expect(await statuses({ ...signedIn, 'content-type': 'application/x-www-form-urlencoded' }, 'writes')).toEqual([415])
    // The page may do much, but to end the server is for a command.
    expect((await send(port, '/api/system/stop', { method: 'POST', headers: { ...own(port), ...signedIn }, body: '{}' })).status).toBe(401)

    // And none of it did anything.
    expect(await page.get<RunInfo[]>('/api/runs')).toHaveLength(1)
    expect(readdirSync(visibleDir()).sort()).toEqual([EXPORT.replace('.po', '-repaired.po'), EXPORT])
    await isGone(pid)
  }, TIMEOUT_MS)
})

// Stopped as Ctrl+C stops it. Both servers are in the process of this test, one
// after the other, and only the review has one of its own. So this is no proof
// for a server whose process is killed.
describe.skipIf(!posix)('a server that is stopped while a review goes', () => {
  /** An agent that answers its nth question once it may. */
  function heldAgent() {
    const dir = join(visibleDir(), '..', 'held')
    mkdirSync(dir)
    const agent = join(dir, 'claude')
    // It ends by itself when the test and its folder are gone.
    writeFileSync(
      agent,
      `#!/bin/sh
echo asked >> '${dir}/asked'
n=$(($(wc -l < '${dir}/asked')))
while [ ! -e '${dir}/may-'$n ] && [ ! -e '${dir}/may-all' ]; do
  [ -d '${dir}' ] || exit 1
  sleep 0.05
done
exec '${process.execPath}' '${fakeClaude}' "$@"
`,
      { mode: 0o755 },
    )
    vi.stubEnv('POLYGLOTS_CLAUDE_BIN', agent)
    return { may: (what: number | 'all') => writeFileSync(join(dir, `may-${what}`), '') }
  }

  it('leaves the review going, and a new server follows it to its end with every event once', async () => {
    const agent = heldAgent()
    // Six batches.
    saveConfig({ defaultLocale: 'tr', batchSize: 1 })
    const first = await startServer()
    const page = await openPage(first)
    const { id, pid } = await page.review((await page.upload()).id)
    const before = follow(page, id)
    agent.may(1)
    await before.until('batch-done')
    expect(await first.stop()).toBe(0)
    await before.ended()

    // It goes on with no server there.
    expect(signal(pid, 0)).toBe(true)
    const written = (): JobEvent['event'][] =>
      readFileSync(join(serveJobsDir(), id, 'events.ndjson'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as JobEvent['event'])
    agent.may(2)
    await vi.waitFor(() => expect(written().filter(({ type }) => type === 'batch-done')).toHaveLength(2), { timeout: 10_000, interval: 50 })

    const second = await startServer()
    // The token of the first is worth nothing now.
    expect((await send(second.port, `/api/runs/${id}`, { headers: session(page.token) })).status).toBe(401)
    const again = await openPage(second)
    expect((await again.get<RunDetail>(`/api/runs/${id}`)).job.state).toBe('running')
    const after = follow(again, id, before.events.at(-1)!.seq)
    await after.until('batch-done')
    agent.may('all')
    expect(await after.until('exit')).toMatchObject({ code: 0 })
    after.close()

    const all = [...before.events, ...after.events]
    expect(seqs(all)).toEqual(upTo(all.length))
    expect(all.map(({ event }) => event)).toEqual(written())
    expect(all.filter(({ event }) => event.type === 'batch-done')).toHaveLength(6)
    expect((await again.get<RunDetail>(`/api/runs/${id}`)).job.state).toBe('done')
    expect(await again.get<FileInfo[]>(`/api/runs/${id}/files`)).toHaveLength(1)
    await isGone(pid)
    expect([...first.err, ...second.err]).toEqual([])
  }, TIMEOUT_MS)
})
