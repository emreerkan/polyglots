import type { Changed, FileInfo, JobEvent, JobInfo, ReplyAnswer, RunInfo, SystemInfo } from '../../src/serve/api-types.js'
import { json, notFound, openStream, serve, type Asked } from './helpers.js'

// The server as a screen with runs sees it: the files, the runs with their
// events and the event stream, answered from memory with the shapes of
// src/serve/api-types.ts. It refuses what the server refuses, in its words, and
// a path it does not know is a 404 as there. test/page-and-server/fake.test.ts
// sends both the same requests: extend that with what you add here.
//
// A screen of another area gives it the routes of its own:
//
//   server.on('GET /api/settings', () => ({ batchSize: 100 }))
//   server.on('PUT /api/settings', ({ sent }) => ((settings = sent), settings))
//   server.on('GET /api/projects/:slug', ({ params, query }) => json({ message: 'No.' }, 404))
//
// What such a function gives is the answer, as JSON, or a Response that is
// sent as it is. It comes before the routes in here, so a test can also take
// the place of one of these.

export interface OwnRequest extends Asked {
  /** What stands in the place of `:slug`, by its name, decoded. */
  params: Record<string, string>
  query: URLSearchParams
  /** The body, when it was sent as JSON. */
  sent: unknown
}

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
  /** Changes a run. Another state is told with a notice, and nothing else is, as the server does it. */
  change(id: string, patch: Partial<JobInfo>): void
  /** Says that something has changed, to every page that listens. */
  tell(kind: Changed): void
  /** Answers a route of another area, "GET /api/projects/:slug": see above. */
  on(route: string, answer: (request: OwnRequest) => unknown): void
  refuse(route: string, status: number, message: string): void
  allow(route: string): void
  /** How many streams watch the run. */
  streams(id: string): number
}

export const fileInfo = (name: string, id = `id-of-${name}`): FileInfo => ({
  id, name, size: 2048, modifiedAt: 1_798_000_000_000, ...(/-(repaired|problems)\.po$/i.test(name) ? { isReviewOutput: true as const } : {}),
})

/** The files a review of this one keeps to itself while it goes: what it reads, and either name of what it writes. */
const heldBy = (name: string): string[] => [name, name.replace(/\.po$/i, '-repaired.po'), name.replace(/\.po$/i, '-problems.po')]

export function fakeRuns(): FakeRuns {
  const jobs = new Map<string, { info: JobInfo; events: JobEvent[] }>()
  const refused = new Map<string, () => Response>()
  const added: Array<{ method: string; pattern: RegExp; answer: (request: OwnRequest) => unknown }> = []
  const streams = new Set<{ job: string | null; stream: ReturnType<typeof openStream> }>()
  const live = () => [...streams].filter(({ stream }) => !stream.closed())
  const stamp = (event: Record<string, unknown>, seq: number): JobEvent => ({ seq, event: { t: seq, ...event } as JobEvent['event'] })
  const refuse = (status: number, message: string) => json({ message }, status)
  const noRun = () => refuse(404, 'No such run.')
  const tell = (kind: Changed): void => {
    for (const { stream } of live()) stream.send({ changed: kind })
  }
  const parsed = (body: unknown): Record<string, unknown> => JSON.parse(typeof body === 'string' && body !== '' ? body : '{}') as Record<string, unknown>

  function start(body: Record<string, unknown>): Response {
    const { kind, fileId } = body
    if (kind !== 'review' && kind !== 'translate' && kind !== 'fetch') return refuse(400, 'There is no such kind of run.')
    if (kind !== 'review') return refuse(501, `${kind === 'fetch' ? 'Fetch' : 'Translate'} is not in the web interface yet.`)
    const file = [...fake.files, ...[...fake.results.values()].flat()].find((f) => f.id === fileId)
    if (!file) return refuse(404, 'No such file. Choose it again.')
    const going = [...jobs.values()].filter(({ info }) => info.endedAt === undefined).flatMap(({ info }) => (info.files ?? []).flatMap(({ name }) => heldBy(name)))
    const taken = heldBy(file.name).find((name) => going.includes(name))
    if (taken !== undefined) return refuse(409, `A run already works on ${taken}. Wait for it to end, or stop it.`)
    const id = `started-${jobs.size + 1}`
    fake.put({ id, kind, title: file.name, files: [{ id: file.id, name: file.name }] })
    tell('jobs')
    return json(jobs.get(id)!.info)
  }

  function control({ info }: { info: JobInfo }, { word }: Record<string, unknown>): Response {
    if (!['pause', 'resume', 'stop', 'end'].includes(String(word))) return refuse(400, 'The word must be pause, resume, stop or end.')
    // A run that is ended is gone a moment later: a test says so with change.
    if (info.endedAt === undefined && (word === 'stop' || word === 'end')) fake.change(info.id, { state: 'stopping' })
    return json(info)
  }

  async function answer(asked: Asked): Promise<Response> {
    const { method, path, body, signal } = asked
    const { pathname, searchParams: query } = new URL(path, 'http://127.0.0.1')
    const refusal = refused.get(`${method} ${pathname}`)
    if (refusal) return refusal()
    for (const own of added) {
      const found = own.method === method ? own.pattern.exec(pathname) : null
      if (!found) continue
      const params = Object.fromEntries(Object.entries(found.groups ?? {}).map(([name, value]) => [name, decodeURIComponent(value)]))
      const isJson = asked.headers.get('content-type') === 'application/json'
      const said = await own.answer({ ...asked, params, query, sent: isJson ? parsed(body) : undefined })
      return said instanceof Response ? said : json(said)
    }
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
      const saved = fileInfo(query.get('name')!)
      fake.files = [saved, ...fake.files]
      return json(saved)
    }
    const file = /^\/api\/files\/([^/]+)(\/reveal)?$/.exec(pathname)
    if (file) {
      const id = decodeURIComponent(file[1]!)
      if (![...fake.files, ...[...fake.results.values()].flat()].some((f) => f.id === id)) return refuse(404, 'No such file. Choose it again.')
      return file[2] ? json({ opened: fake.opensFolder }) : new Response(`bytes of ${id}`)
    }
    if (pathname === '/api/runs') {
      if (method === 'GET') return json([...fake.elsewhere, ...[...jobs.values()].map((j) => j.info)].sort((a, b) => b.startedAt - a.startedAt))
      return start(parsed(body))
    }
    const run = /^\/api\/runs\/([^/]+)(\/\w+)?$/.exec(pathname)
    if (!run) return notFound()
    const id = decodeURIComponent(run[1]!)
    const job = jobs.get(id)
    if (!job) return noRun()
    if (run[2] === '/files') return json(fake.results.get(id) ?? [])
    if (run[2] === '/reply') {
      if (!job.events.some(({ event }) => event.type === 'done')) {
        return refuse(409, job.info.endedAt === undefined ? 'The run has no result yet.' : 'The run ended without a result, so there is no reply.')
      }
      const said = fake.reply(query, id)
      return said instanceof Response || said instanceof Promise ? said : json(said)
    }
    if (run[2] === '/control') return control(job, parsed(body))
    if (run[2] !== undefined) return notFound()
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
      version: '1.16.0', locale: 'tr', reviewer: 'claude', workingFolder: '/home/me/polyglots',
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
      const { info, events } = jobs.get(id)!
      const e = stamp(event, events.length)
      if (event.type === 'run') info.runIds.push(event.id as number)
      events.push(e)
      // The general stream has the events of every run.
      for (const { job, stream } of live()) if (job === id || job === null) stream.send({ job: id, ...e })
    },
    change(id, patch) {
      const { info } = jobs.get(id)!
      const before = info.state
      Object.assign(info, patch)
      if (info.state !== before) tell('jobs')
    },
    tell,
    on(route, answer) {
      const [method = '', path = ''] = route.split(' ')
      // The last one that is given for a route is the one that answers.
      added.unshift({ method, pattern: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), answer })
    },
    refuse: (route, status, message) => void refused.set(route, () => json({ message }, status)),
    allow: (route) => void refused.delete(route),
    streams: (id) => live().filter(({ job }) => job === id).length,
  }
  return fake
}
