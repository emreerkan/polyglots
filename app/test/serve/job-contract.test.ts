import { appendFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { JobsClosedError, type JobEvent, type JobManager, type StartOptions } from '../../src/serve/jobs.js'
import { eventsFile, infoOf, manager, seen, until } from './job-helpers.js'
import { fakeJobs } from './services.js'

// The tests of the routes run on a fake job manager. What they rely on is asked
// here of the fake and of the real one, or the routes would be right about a
// manager that does not exist.

interface Kind {
  jobs: JobManager
  /** Starts a job that goes on until it is told to end. Its first two events are there. */
  start(opts?: StartOptions): Promise<string>
  emit(id: string, event: { type: string }): void
  /** The run ends by itself, and well. */
  finish(id: string): Promise<void>
  /** The run says these words as an error, and ends. */
  fail(id: string, message: string): Promise<void>
}

const kinds: Array<[string, () => Kind]> = [
  [
    'the real one',
    () => {
      const jobs = manager()
      const emit = (id: string, event: Record<string, unknown>) => appendFileSync(eventsFile(id), `${JSON.stringify({ t: 1, ...event })}\n`)
      return {
        jobs,
        emit,
        async start(opts) {
          const { id } = jobs.start('review', ['idle'], 'a.po', opts)
          await seen(jobs, id, 'ready')
          return id
        },
        async finish(id) {
          emit(id, { type: 'exit', code: 0 })
          await until(() => expect(infoOf(jobs, id).state).toBe('done'))
          process.kill(infoOf(jobs, id).pid, 'SIGKILL')
        },
        async fail(id, message) {
          emit(id, { type: 'error', message })
          emit(id, { type: 'exit', code: 1 })
          await until(() => expect(infoOf(jobs, id).state).toBe('failed'))
          process.kill(infoOf(jobs, id).pid, 'SIGKILL')
        },
      }
    },
  ],
  [
    'the fake one',
    () => {
      const jobs = fakeJobs()
      return {
        jobs,
        emit: (id, event) => jobs.emit(id, event),
        async start(opts) {
          const { id } = jobs.start('review', ['idle'], 'a.po', opts)
          for (const type of ['job', 'ready']) jobs.emit(id, { type })
          return id
        },
        async finish(id) {
          jobs.emit(id, { type: 'exit', code: 0 })
          jobs.change(id, { state: 'done', endedAt: 1 })
        },
        async fail(id, message) {
          jobs.emit(id, { type: 'error', message })
          jobs.emit(id, { type: 'exit', code: 1 })
          jobs.change(id, { state: 'failed', endedAt: 1, reason: message })
        },
      }
    },
  ],
]

describe.each(kinds)('a job manager: %s', (_, make) => {
  it('tells of a job before start returns, once, and lists it', () => {
    const { jobs } = make()
    const told: string[] = []
    jobs.onChange((info) => told.push(info.state))
    const started = jobs.start('review', ['idle'], 'a.po')
    expect(told).toEqual(['running'])
    expect(started).toMatchObject({ kind: 'review', title: 'a.po', state: 'running' })
    expect(jobs.list().map((job) => job.id)).toEqual([started.id])
    expect(jobs.running()).toBe(1)
  })

  it('has the files that a job reads and writes held until it ends', async () => {
    const { jobs, start, finish } = make()
    const id = await start({ files: ['/a.po'], writes: ['/a-repaired.po'] })
    for (const file of ['/a.po', '/a-repaired.po']) expect(jobs.holderOf(file)?.id).toBe(id)
    expect(jobs.holderOf('/b.po')).toBeUndefined()
    // A copy: whoever has it cannot change what the manager knows.
    jobs.pathsOf(id).push('/b.po')
    expect(jobs.pathsOf(id)).toEqual(['/a.po'])
    await finish(id)
    for (const file of ['/a.po', '/a-repaired.po']) expect(jobs.holderOf(file)).toBeUndefined()
    expect(jobs.pathsOf(id)).toEqual(['/a.po'])
    expect(jobs.pathsOf('nope')).toEqual([])
    expect(jobs.running()).toBe(0)
  })

  // On the usual disk of a Mac or of Windows these are one file (N-64).
  it('holds a file under every spelling of its name', async () => {
    const { jobs, start } = make()
    const id = await start({ files: ['/Çeviri.po'], writes: ['/Çeviri-repaired.po'] })
    for (const file of ['/çeviri.po', '/ÇEVIRI-Repaired.po', '/Çeviri.po'.normalize('NFD')]) expect(jobs.holderOf(file)?.id).toBe(id)
  })

  // What a fetch learns only on the way: the parts of a release.
  it('holds every file that a name with a * stands for, and asks for them the same way', async () => {
    const { jobs, start } = make()
    const id = await start({ writes: ['/f/wp-dev-*-tr.po'] })
    for (const file of ['/f/wp-dev-admin-tr.po', '/f/WP-dev-admin-network-tr.po', '/f/wp-dev-*-tr.po']) expect(jobs.holderOf(file)?.id).toBe(id)
    for (const file of ['/f/wp-dev-tr.po', '/f/wp-dev-admin-de.po', '/f/x/wp-dev-admin-tr.po', '/f/wp-dev-a/b-tr.po']) expect([file, jobs.holderOf(file)]).toEqual([file, undefined])
    const other = await start({ files: ['/g/wp-dev-cc-tr.po'] })
    expect(jobs.holderOf('/g/wp-dev-*-tr.po')?.id).toBe(other)
  })

  // A folder can have any name, and only that of a file is ever a pattern.
  it('takes a * in the name of a folder for what it is', async () => {
    const { jobs, start } = make()
    const id = await start({ files: ['/my * work/a.po'], writes: ['/my * work/wp-dev-*-tr.po'] })
    for (const file of ['/my * work/a.po', '/My * work/wp-dev-admin-tr.po', '/my * work/wp-dev-*-tr.po']) expect([file, jobs.holderOf(file)?.id]).toEqual([file, id])
    for (const file of ['/my own work/a.po', '/my own work/wp-dev-admin-tr.po']) expect([file, jobs.holderOf(file)]).toEqual([file, undefined])
  })

  // Two fetches of a hundred names each: every name is up to fifteen files.
  it('answers for a long list at once', async () => {
    const { jobs, start } = make()
    const names = (from: string) => Array.from({ length: 1500 }, (_, i) => `/a/folder/of/some/length/wp-plugins-${from}-${i}-tr.po`)
    const id = await start({ writes: [...names('one'), '/a/folder/of/some/length/wp-dev-*-tr.po'] })
    const others = names('two')
    const from = performance.now()
    for (const file of others) expect(jobs.holderOf(file)).toBeUndefined()
    expect(performance.now() - from).toBeLessThan(300)
    expect(jobs.holderOf(names('one')[1499]!)?.id).toBe(id)
  })

  it('is stopping from the word on, tells it once, and takes no other word but the end', async () => {
    const { jobs, start } = make()
    const id = await start()
    const told: string[] = []
    jobs.onChange((info) => told.push(info.state))
    for (const word of ['stop', 'stop', 'pause', 'resume', 'end'] as const) jobs.control(id, word)
    expect(infoOf(jobs, id).state).toBe('stopping')
    expect(told).toEqual(['stopping'])
  })

  it('does nothing for a job that has ended, and knows no job that is not there', async () => {
    const { jobs, start, finish } = make()
    const id = await start()
    await finish(id)
    const told: string[] = []
    jobs.onChange((info) => told.push(info.state))
    for (const word of ['pause', 'stop', 'end'] as const) jobs.control(id, word)
    expect([infoOf(jobs, id).state, told]).toEqual(['done', []])
    expect(() => jobs.control('nope', 'stop')).toThrow('No such job')
    expect(() => jobs.events('nope')).toThrow('No such job')
  })

  it('lists a job that failed with the reason, and no other with one', async () => {
    const { jobs, start, finish, fail } = make()
    const [bad, good] = [await start(), await start()]
    await fail(bad, 'Claude is not signed in.')
    await finish(good)
    expect(infoOf(jobs, bad).reason).toBe('Claude is not signed in.')
    expect(infoOf(jobs, good)).not.toHaveProperty('reason')
  })

  it('gives the events after a number, up to a limit, and each new one to who listens', async () => {
    const { jobs, start, emit } = make()
    const id = await start()
    const got: Array<[string, JobEvent]> = []
    const leave = jobs.subscribe((of, e) => got.push([of, e]))
    for (const type of ['one', 'two']) emit(id, { type })
    await until(() => expect(got).toHaveLength(2))
    expect(got.map(([of, e]) => [of, e.seq, e.event.type])).toEqual([[id, 2, 'one'], [id, 3, 'two']])
    expect(jobs.events(id).map((e) => e.seq)).toEqual([0, 1, 2, 3])
    expect(jobs.events(id, 0, 2).map((e) => e.seq)).toEqual([1, 2])
    expect(jobs.events(id, 3)).toEqual([])
    leave()
    emit(id, { type: 'three' })
    await until(() => expect(jobs.events(id)).toHaveLength(5))
    expect(got).toHaveLength(2)
  })

  it('starts nothing once it closes, and keeps what goes on', async () => {
    const { jobs, start } = make()
    const id = await start()
    jobs.closing()
    expect(() => jobs.start('review', ['idle'], 'b.po')).toThrow(JobsClosedError)
    expect(jobs.list().map((job) => job.id)).toEqual([id])
    expect(jobs.running()).toBe(1)
  })
})
