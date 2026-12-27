import type { FileInfo, JobEvent, JobInfo, ReplyAnswer, RunInfo, SystemInfo } from '../../src/serve/api-types.js'
import { json, openStream, serve, type Asked } from './helpers.js'

// The server as a screen with runs sees it: the files, the runs with their
// events and the event stream, answered from memory with the shapes of
// src/serve/api-types.ts.

export interface FakeRuns {
  asked: Asked[]
  /** The requests to a route, "POST /api/runs". */
  to(route: string): Asked[]
  info: SystemInfo
  files: FileInfo[]
  elsewhere: RunInfo[]
  /** What a run wrote, by its id. */
  results: Map<string, FileInfo[]>
  reply: (query: URLSearchParams, id: string) => ReplyAnswer | Response | Promise<Response>
  pageSize: number
  /** How long each answer takes. At once, two answers can come before the page is drawn. */
  answersAfterMs: number
  opensFolder: boolean
  put(job: Partial<JobInfo> & { id: string }, events?: Array<Record<string, unknown>>): void
  /** One more event, told to whoever watches the run. */
  emit(id: string, event: Record<string, unknown>): void
  /** Another state, told with a notice as the server does it. */
  change(id: string, patch: Partial<JobInfo>): void
  refuse(route: string, status: number, message: string): void
  allow(route: string): void
  /** How many streams watch the run. */
  streams(id: string): number
}

export const fileInfo = (name: string, id = `id-of-${name}`): FileInfo => ({ id, name, size: 2048, modifiedAt: 1_798_000_000_000 })

export function fakeRuns(): FakeRuns {
  const jobs = new Map<string, { info: JobInfo; events: JobEvent[] }>()
  const refused = new Map<string, () => Response>()
  const streams = new Set<{ job: string | null; stream: ReturnType<typeof openStream> }>()
  const live = () => [...streams].filter(({ stream }) => !stream.closed())
  const stamp = (event: Record<string, unknown>, seq: number): JobEvent => ({ seq, event: { t: seq, ...event } as JobEvent['event'] })
  const noRun = () => json({ message: 'No such run.' }, 404)

  function answer({ method, path, body, signal }: Asked): Response | Promise<Response> {
    const { pathname, searchParams: query } = new URL(path, 'http://127.0.0.1')
    const refusal = refused.get(`${method} ${pathname}`)
    if (refusal) return refusal()
    if (pathname === '/api/events') {
      const job = query.get('job')
      const found = job === null ? undefined : jobs.get(job)
      if (job !== null && !found) return noRun()
      const stream = openStream(signal)
      streams.add({ job, stream })
      const after = Number(query.get('after') ?? -1)
      for (const e of found?.events ?? []) if (e.seq > after) stream.send({ job, ...e })
      return stream.response
    }
    if (pathname === '/api/system/info') return json(fake.info)
    if (pathname === '/api/session/requests') return json({ requests: [] })
    if (pathname === '/api/files') {
      if (method === 'GET') return json(fake.files)
      const added = fileInfo(query.get('name')!)
      fake.files = [added, ...fake.files]
      return json(added)
    }
    const file = /^\/api\/files\/([^/]+)(\/reveal)?$/.exec(pathname)
    if (file) return file[2] ? json({ opened: fake.opensFolder }) : new Response(`bytes of ${decodeURIComponent(file[1]!)}`)
    if (pathname === '/api/runs') {
      if (method === 'GET') return json([...fake.elsewhere, ...[...jobs.values()].map((j) => j.info)].sort((a, b) => b.startedAt - a.startedAt))
      const { kind, fileId } = JSON.parse(String(body)) as { kind: JobInfo['kind']; fileId?: string }
      const id = `started-${jobs.size + 1}`
      const file = fake.files.find((f) => f.id === fileId)
      // A fetch has no file, and is called after what it fetches.
      fake.put({ id, kind, title: file?.name ?? kind, files: file ? [{ id: file.id, name: file.name }] : [] })
      return json(jobs.get(id)!.info)
    }
    const run = /^\/api\/runs\/([^/]+)(\/\w+)?$/.exec(pathname)
    const id = decodeURIComponent(run?.[1] ?? '')
    const job = jobs.get(id)
    if (!run || !job) return noRun()
    if (run[2] === '/files') return json(fake.results.get(id) ?? [])
    if (run[2] === '/reply') {
      const said = fake.reply(query, id)
      return said instanceof Response || said instanceof Promise ? said : json(said)
    }
    if (run[2] === '/control') {
      const { word } = JSON.parse(String(body)) as { word: string }
      if (word === 'stop') fake.change(id, { state: 'stopping' })
      return json(job.info)
    }
    const page = job.events.filter((e) => e.seq > Number(query.get('after') ?? -1)).slice(0, fake.pageSize)
    return json({ job: job.info, events: page, more: page.length === fake.pageSize })
  }

  const fake: FakeRuns = {
    asked: serve(async (asked) => {
      if (fake.answersAfterMs > 0) await new Promise((resolve) => setTimeout(resolve, fake.answersAfterMs))
      return answer(asked)
    }),
    to: (route) => fake.asked.filter(({ method, path }) => `${method} ${path.split('?')[0]}` === route),
    info: {
      version: '1.16.0', locale: 'tr_TR', reviewer: 'claude', workingFolder: '/home/me/polyglots',
      setup: { steps: { locale: 'done', provider: 'done', keys: 'done', glossary: 'done', memory: 'done', rules: 'done' }, done: 6, total: 6 },
    },
    files: [],
    elsewhere: [],
    results: new Map(),
    reply: () => ({ templates: [] }),
    pageSize: 500,
    answersAfterMs: 0,
    opensFolder: true,
    put: (info, events = []) =>
      void jobs.set(info.id, {
        info: { kind: 'review', title: 'woo-tr.po', state: 'running', startedAt: 1_798_000_000_000, pid: 42, runIds: [], files: [], ...info },
        events: events.map(stamp),
      }),
    emit(id, event) {
      const { events } = jobs.get(id)!
      const e = stamp(event, events.length)
      events.push(e)
      for (const { job, stream } of live()) if (job === id) stream.send({ job: id, ...e })
    },
    change(id, patch) {
      Object.assign(jobs.get(id)!.info, patch)
      for (const { stream } of live()) stream.send({ changed: 'jobs' })
    },
    refuse: (route, status, message) => void refused.set(route, () => json({ message }, status)),
    allow: (route) => void refused.delete(route),
    streams: (id) => live().filter(({ job }) => job === id).length,
  }
  return fake
}
