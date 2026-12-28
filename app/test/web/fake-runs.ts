import type { Changed, DraftEngines, FileCheck, FileInfo, JobEvent, JobInfo, ProjectInfo, ReplyAnswer, RepliesAnswer, RunInfo, SystemInfo } from '../../src/serve/api-types.js'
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
  /** How a file stands, by its id: a number is one in order, with as many strings. */
  strings: (id: string) => number | FileCheck | Response
  elsewhere: RunInfo[]
  /** What a run wrote, by its id. */
  results: Map<string, FileInfo[]>
  /** What a run over several files has to post back, by its id. */
  replies: Map<string, Array<Omit<RepliesAnswer['replies'][number], 'answer'>>>
  engines: DraftEngines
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
  /** Says that it stops. */
  stop(): void
  /** Lets go of every page, as a server that ends. */
  dropStreams(): void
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

/** A project as the server names it, with an id that a test can read. */
export const projectInfo = (path: string, patch: Partial<ProjectInfo> = {}): ProjectInfo => ({
  id: `id-of-${path}`, path, kind: ({ 'wp-plugins': 'plugin', 'wp-themes': 'theme', wp: 'core', meta: 'meta', apps: 'app' } as const)[path.split('/')[0]!] ?? 'unknown', ...patch,
})

/** The files that a project can become: enough for a theme and a plugin, by their paths. */
function exportsOf(path: string): string[] {
  const [type, slug, branch] = path.split('/')
  const branches = type !== 'wp-plugins' ? [undefined] : branch === undefined ? ['dev', 'stable', 'dev-readme', 'stable-readme'] : [branch]
  return branches.map((one) => `${[type, slug, one].filter((part) => part !== undefined).join('-')}-tr.po`)
}

/** The files a review of this one keeps to itself while it goes: what it reads, and either name of what it writes. A translate has the first alone. */
const heldBy = (name: string, kind = 'review'): string[] => kind === 'translate' ? [name] : [name, name.replace(/\.po$/i, '-repaired.po'), name.replace(/\.po$/i, '-problems.po')]

export function fakeRuns(): FakeRuns {
  const jobs = new Map<string, { info: JobInfo; events: JobEvent[] }>()
  /** The files that each fetch is going to write. */
  const fetching = new Map<string, string[]>()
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

  function engineProblem(id: unknown = fake.engines.chosen): Response | undefined {
    const engine = fake.engines.engines.find((one) => one.id === id)
    if (!engine) return refuse(400, 'There is no such service for machine translation.')
    return engine.needs === 'key' ? refuse(409, `${engine.id === 'deepl' ? 'DeepL' : 'OpenAI'} needs an API key. Add it in the settings, or choose another service for machine translation.`) : undefined
  }

  /** The names of the projects by their ids, which this server makes of them. */
  function pathsOf(ids: unknown): string[] | Response {
    if (!Array.isArray(ids) || ids.length === 0) return refuse(400, 'Choose at least one project.')
    return ids.every((id) => String(id).startsWith('id-of-')) ? ids.map((id) => String(id).slice('id-of-'.length)) : refuse(404, 'No such project. Add it again.')
  }

  function startFetch(body: Record<string, unknown>): Response {
    if (body.get !== 'waiting' && body.get !== 'untranslated') return refuse(400, 'What to get must be waiting or untranslated.')
    const paths = pathsOf(body.projectIds)
    if (paths instanceof Response) return paths
    if (fake.info.locale === undefined) return refuse(409, 'Choose your locale first, in the setup.')
    const missing = body.get === 'untranslated' ? engineProblem(body.engine) : undefined
    if (missing) return missing
    const exports = paths.flatMap(exportsOf)
    const going = [...fetching].filter(([id]) => jobs.get(id)!.info.endedAt === undefined).flatMap(([, held]) => held)
    const taken = exports.find((name) => going.includes(name))
    if (taken !== undefined) return refuse(409, `A run already works on ${taken}. Wait for it to end, or stop it.`)
    const id = `started-${jobs.size + 1}`
    fetching.set(id, exports)
    fake.put({ id, kind: 'fetch', title: paths.length === 1 ? paths[0]! : `${paths[0]} and ${paths.length - 1} more` })
    tell('jobs')
    return json(jobs.get(id)!.info)
  }

  /** Every line is a project, but one with a space in it. */
  function addProjects({ text }: Record<string, unknown>): Response {
    const lines = typeof text === 'string' ? text.split('\n').map((line) => line.trim()).filter((line) => line !== '') : []
    if (lines.length === 0) return refuse(400, 'Type a name, or paste an address of translate.wordpress.org.')
    const isOne = (line: string) => !line.includes(' ')
    // An address as the server reads it, enough for a test.
    const pathOf = (line: string) => /\/(wp-(?:plugins|themes)\/[^/]+)/.exec(line)?.[1] ?? line
    return json({ projects: lines.filter(isOne).map((line) => projectInfo(pathOf(line))), unknown: lines.filter((line) => !isOne(line)) })
  }

  function start(body: Record<string, unknown>): Response {
    const { kind, fileId } = body
    if (kind !== 'review' && kind !== 'translate' && kind !== 'fetch') return refuse(400, 'There is no such kind of run.')
    if (kind === 'fetch') return startFetch(body)
    if (kind === 'translate') {
      if (body.mode !== 'pending' && body.mode !== 'all') return refuse(400, 'What to translate must be pending or all.')
      const missing = engineProblem(body.engine)
      if (missing) return missing
    }
    const file = [...fake.files, ...[...fake.results.values()].flat()].find((f) => f.id === fileId)
    if (!file) return refuse(404, 'No such file. Choose it again.')
    const going = [...jobs.values()].filter(({ info }) => info.endedAt === undefined).flatMap(({ info }) => (info.files ?? []).flatMap(({ name }) => heldBy(name, info.kind)))
    const taken = heldBy(file.name, kind).find((name) => going.includes(name))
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
    const file = /^\/api\/files\/([^/]+)(\/reveal|\/strings)?$/.exec(pathname)
    if (file) {
      const id = decodeURIComponent(file[1]!)
      if (![...fake.files, ...[...fake.results.values()].flat()].some((f) => f.id === id)) return refuse(404, 'No such file. Choose it again.')
      if (file[2] === '/strings') {
        const strings = fake.strings(id)
        return strings instanceof Response ? strings : json(typeof strings === 'number' ? { state: 'ready', strings } satisfies FileCheck : strings)
      }
      return file[2] ? json({ opened: fake.opensFolder }) : new Response(`bytes of ${id}`)
    }
    if (pathname === '/api/runs') {
      if (method === 'GET') return json([...fake.elsewhere, ...[...jobs.values()].map((j) => j.info)].sort((a, b) => b.startedAt - a.startedAt))
      return start(parsed(body))
    }
    if (pathname === '/api/draft-engines') return json(fake.engines)
    if (pathname === '/api/projects/search') return json({ projects: [], isListed: false, failed: [] })
    if (pathname === '/api/projects') return addProjects(parsed(body))
    if (pathname === '/api/projects/check') {
      const paths = pathsOf(parsed(body).projectIds)
      return paths instanceof Response ? paths : json(paths.map((one) => ({ id: `id-of-${one}`, found: [{ path: one, state: 'ready', count: 5 }], suggestions: [] })))
    }
    const run = /^\/api\/runs\/([^/]+)(\/\w+)?$/.exec(pathname)
    if (!run) return notFound()
    const id = decodeURIComponent(run[1]!)
    const job = jobs.get(id)
    if (!job) return noRun()
    if (run[2] === '/files') return json(fake.results.get(id) ?? [])
    if (run[2] === '/replies') return job.info.endedAt === undefined ? refuse(409, 'The run has no result yet.') : json({ replies: (fake.replies.get(id) ?? []).map((one) => ({ ...one, answer: fake.reply(new URLSearchParams({ unit: one.unit }), id) })) })
    if (run[2] === '/reply' && query.has('unit')) {
      if (job.info.endedAt === undefined) return refuse(409, 'The run has no result yet.')
      if (!fake.replies.get(id)?.some(({ unit }) => unit === query.get('unit'))) return refuse(404, 'There is no reply for this project.')
    } else if (run[2] === '/reply') {
      if (!job.events.some(({ event }) => event.type === 'done')) {
        return refuse(409, job.info.endedAt === undefined ? 'The run has no result yet.' : 'The run ended without a result, so there is no reply.')
      }
    }
    if (run[2] === '/reply') {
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
    strings: () => 1359,
    elsewhere: [],
    results: new Map(),
    replies: new Map(),
    engines: { chosen: 'deepl', engines: [{ id: 'deepl' }, { id: 'openai', needs: 'key' }, { id: 'local', model: 'qwen3:8b' }, { id: 'none' }] },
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
    stop: () => live().forEach(({ stream }) => stream.send({ stopping: true })),
    dropStreams: () => live().forEach(({ stream }) => stream.end()),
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
