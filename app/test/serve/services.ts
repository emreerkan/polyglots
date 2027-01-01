import { onTestFinished, vi } from 'vitest'
import { hasRunWith } from '../../src/jobs/runs.js'
import { createBusy } from '../../src/serve/busy.js'
import { createChanges } from '../../src/serve/changes.js'
import { heldBy, JobsClosedError, type JobEvent, type JobInfo, type JobManager } from '../../src/serve/jobs.js'
import { startServe, type ServeHandle, type WebAssets } from '../../src/serve/server.js'
import { routes } from '../../src/serve/api/index.js'
import { readConfig } from '../../src/serve/safe-config.js'
import type { Services } from '../../src/serve/services.js'
import { createSessions } from '../../src/serve/session.js'
import { createServedFiles, workingFolder } from '../../src/serve/working-folder.js'
import { fakeCommands } from '../tui/helpers.js'
import { post, send, type Reply } from './helpers.js'

/** Has the code take this computer for a Mac until the test is over. */
export function onMacOS(): void {
  const spy = vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  onTestFinished(() => spy.mockRestore())
}

export interface FakeJobs extends JobManager {
  // What start was given, in order.
  started: Array<{ kind: string; args: string[]; title: string; cwd?: string }>
  controlled: Array<[string, string]>
  /** Puts a job there with these events. */
  put(info: Partial<JobInfo> & { id: string }, events?: Array<Record<string, unknown>>, paths?: string[]): void
  /** One more event, told as the real manager tells it. */
  emit(id: string, event: Record<string, unknown>): void
  /** Another state, or another fact, which alone is told to nobody. */
  change(id: string, patch: Partial<JobInfo>): void
  // The limit of every call of events.
  limits: Array<number | undefined>
  listeners(): number
}

/**
 * A job manager with no process and no file behind it. job-contract.test.ts
 * holds it and the real one to the same cases. What a real run does by itself,
 * a test does with emit and change: an event here changes no state.
 */
export function fakeJobs(): FakeJobs {
  const jobs = new Map<string, { info: JobInfo; events: JobEvent[] }>()
  const onEvent = new Set<(id: string, e: JobEvent) => void>()
  const onChange = new Set<(info: JobInfo) => void>()
  const of = (id: string) => {
    const job = jobs.get(id)
    if (!job) throw new Error(`No such job: ${id}`)
    return job
  }
  const held = new Map<string, string[]>()
  const holds = new Map<string, (file: string) => boolean>()
  let closed = false
  const tell = (info: JobInfo): void => onChange.forEach((listener) => listener({ ...info }))
  const fake: FakeJobs = {
    started: [],
    controlled: [],
    limits: [],
    listeners: () => onEvent.size + onChange.size,
    put(info, events = [], paths = []) {
      held.set(info.id, paths)
      holds.set(info.id, heldBy(paths))
      jobs.set(info.id, {
        info: { kind: 'review', title: 'a.po', state: 'running', startedAt: 1000, pid: 4242, runIds: [], ...info },
        events: events.map((event, seq) => ({ seq, event: { t: seq, ...event } as JobEvent['event'] })),
      })
    },
    emit(id, event) {
      const { events } = of(id)
      const e = { seq: events.length, event: { t: 0, ...event } as JobEvent['event'] }
      events.push(e)
      for (const listener of onEvent) listener(id, e)
    },
    change(id, patch) {
      const { info } = of(id)
      const before = info.state
      Object.assign(info, patch)
      if (info.state !== before) tell(info)
    },
    start(kind, args, title, { files = [], writes = [], cwd } = {}) {
      if (closed) throw new JobsClosedError()
      fake.started.push({ kind, args, title, ...(cwd === undefined ? {} : { cwd }) })
      const id = `job${fake.started.length}`
      fake.put({ id, kind, title }, [], files)
      holds.set(id, heldBy([...files, ...writes]))
      tell(of(id).info)
      return { ...of(id).info }
    },
    holderOf: (file) => fake.list().find((job) => job.endedAt === undefined && holds.get(job.id)!(file)),
    pathsOf: (id) => [...(held.get(id) ?? [])],
    list: () => [...jobs.values()].map(({ info }) => ({ ...info })).sort((a, b) => b.startedAt - a.startedAt),
    events(id, after = -1, limit) {
      fake.limits.push(limit)
      return of(id).events.filter((e) => e.seq > after).slice(0, limit)
    },
    subscribe: (listener) => (onEvent.add(listener), () => void onEvent.delete(listener)),
    onChange: (listener) => (onChange.add(listener), () => void onChange.delete(listener)),
    control(id, word) {
      const { info } = of(id)
      if (info.endedAt !== undefined || (info.state === 'stopping' && word !== 'end')) return
      fake.controlled.push([id, word])
      if (word === 'stop' || word === 'end') fake.change(id, { state: 'stopping' })
    },
    running: () => fake.list().filter((job) => job.endedAt === undefined).length,
    closing: () => void (closed = true),
    close() {
      closed = true
      onEvent.clear()
      onChange.clear()
    },
  }
  return fake
}

/** Services over the commands of the terminal app's tests, with the real files and folder. */
export function fakeServices(patch: Partial<Services> = {}): Services {
  const commands = { ...fakeCommands(), ...patch }
  const folder = (): string => workingFolder(readConfig(commands))
  return {
    ...commands,
    jobs: fakeJobs(),
    sessions: createSessions(Buffer.alloc(32, 3)),
    files: createServedFiles(folder),
    changes: createChanges(),
    busy: createBusy(),
    termCount: (locale) => commands.glossaryCount(locale) ?? 0,
    onError: () => {},
    workingFolder: folder,
    // Never the real one: it would open a window on the desktop of whoever runs the tests.
    showInFolder: async () => true,
    // Nor the agents, which a test has none of.
    hasRunWith: (provider) => hasRunWith(provider),
    agentModels: { list: async () => ({ models: [], missing: 'no-answer' }), forget: () => {} },
    setStartAtSignIn: async () => {},
    // Nor npm, about a newer version.
    newerVersion: async () => undefined,
    // Nor another polyglots.
    installedVersion: () => undefined,
    startInstalled: () => Promise.reject(new Error('a test started polyglots')),
    version: '9.9.9',
    build: {},
    ...patch,
  }
}

export interface Api {
  port: number
  token: string
  headers: Record<string, string>
  get(path: string): Promise<{ status: number; value: any; res: Reply }>
  post(path: string, body: unknown): Promise<{ status: number; value: any; res: Reply }>
  server: ServeHandle
}

/** The real server with every route of the API, and a page that is signed in. */
export async function startApi(services: Services, onError: (err: Error) => void = () => {}, assets: WebAssets = { index: Buffer.from(''), get: () => undefined }, runningJobs?: () => number): Promise<Api> {
  const { sessions } = services
  const server = await startServe({ port: 0, routes, services, sessions, assets, onError, ...(runningJobs === undefined ? {} : { runningJobs }) })
  const token = sessions.redeem(sessions.issueCode())!
  const headers = { 'x-polyglots-session': token }
  const read = (res: Reply) => ({ status: res.status, value: JSON.parse(res.body), res })
  return {
    port: server.port,
    token,
    headers,
    server,
    get: async (path) => read(await send(server.port, path, { headers })),
    post: async (path, body) => read(await post(server.port, path, body, headers)),
  }
}
