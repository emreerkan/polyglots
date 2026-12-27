import { spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dbFile } from '../../src/paths.js'
import { cliLaunch, createJobManager, type JobEvent, type JobInfo, type JobManager } from '../../src/serve/jobs.js'
import { openDb, replaceGlossary } from '../../src/storage/index.js'
import { wait } from './helpers.js'

// The child runs through tsx's loader in one process. Only the last test
// starts the real CLI, the way the server does from source.
const launch = { command: process.execPath, args: ['--import', import.meta.resolve('tsx'), resolve('test/fixtures/serve/job-child.ts')] }

let dir: string
let managers: JobManager[]
let errors: Error[]

type Options = Partial<Parameters<typeof createJobManager>[0]>
function manager(opts: Options = {}): JobManager {
  const made = createJobManager({ dir, launch, onError: (err) => errors.push(err), ...opts })
  managers.push(made)
  return made
}

beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'polyglots-jobs-')), 'jobs')
  managers = []
  errors = []
})

afterEach(() => {
  // A job outlives its manager by design, so the test ends what is left. Every
  // manager is asked, since a later one may have given a live job up as lost.
  for (const made of managers) {
    made.close()
    for (const { pid, endedAt } of made.list()) {
      if (endedAt !== undefined || pid === process.pid) continue
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
    }
  }
  rmSync(resolve(dir, '..'), { recursive: true, force: true, maxRetries: 5 })
})

const eventsFile = (id: string) => join(dir, id, 'events.ndjson')
const controlFile = (id: string) => join(dir, id, 'control')
const jobFile = (id: string) => join(dir, id, 'job.json')
const savedJob = (id: string) => JSON.parse(readFileSync(jobFile(id), 'utf8')) as Record<string, unknown>

const infoOf = (jobs: JobManager, id: string): JobInfo => jobs.list().find((job) => job.id === id)!
const types = (jobs: JobManager, id: string): string[] => jobs.events(id).map((e) => e.event.type)
const until = (check: () => void) => vi.waitFor(check, { timeout: 10_000, interval: 10 })
const state = (jobs: JobManager, id: string, wanted: JobInfo['state']) => until(() => expect(infoOf(jobs, id).state).toBe(wanted))
const seen = (jobs: JobManager, id: string, type: string) => until(() => expect(types(jobs, id)).toContain(type))

/** A job that goes on, and no manager that follows it. */
async function leftAlone(): Promise<{ id: string }> {
  const jobs = manager()
  const { id } = jobs.start('review', ['idle'], 'a.po')
  await seen(jobs, id, 'ready')
  jobs.close()
  return { id }
}

function withPath<T>(path: string, act: () => T): T {
  const before = process.env.PATH
  process.env.PATH = path
  try {
    return act()
  } finally {
    process.env.PATH = before
  }
}

/**
 * A folder with a ps that writes the job's last lines and then finds some
 * other process: what the real one gives when the run ends just then.
 */
function lastWords(id: string, lines: string): string {
  const bin = join(dir, '..', 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'ps'), `#!/bin/sh\necho '${lines}' >> '${eventsFile(id)}'\necho other\n`, { mode: 0o755 })
  return bin
}

const says = (jobs: JobManager, ...events: Array<Record<string, unknown>>) => jobs.start('review', ['says', JSON.stringify(events)], 'a.po')

describe('a job', () => {
  it('is started with its files and followed to its end', async () => {
    const jobs = manager()
    const before = Date.now()
    const started = jobs.start('review', ['batches', '2', '10'], 'a.po')
    expect(started).toMatchObject({ kind: 'review', title: 'a.po', state: 'running', runIds: [] })
    expect(started.pid).toBeGreaterThan(1)
    expect(started.startedAt).toBeGreaterThanOrEqual(before)
    expect(jobs.running()).toBe(1)

    await state(jobs, started.id, 'done')
    expect(jobs.running()).toBe(0)
    const events = jobs.events(started.id)
    expect(events.map((e) => e.event.type)).toEqual(['job', 'run', 'batch-start', 'batch-done', 'batch-start', 'batch-done', 'done', 'exit'])
    expect(events.map((e) => e.seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(events[0]!.event.argv).toEqual([
      'review',
      'batches',
      '2',
      '10',
      `--json-events=${eventsFile(started.id)}`,
      `--control-file=${controlFile(started.id)}`,
    ])
    const ended = infoOf(jobs, started.id)
    expect(ended).toMatchObject({ runIds: [7], endedAt: events.at(-1)!.event.t })
    expect(savedJob(started.id)).toMatchObject({ id: started.id, kind: 'review', title: 'a.po', runIds: [7], endedAt: ended.endedAt })
    expect(errors).toEqual([])
  })

  it('gives the events after a number, and all of them without one', async () => {
    const jobs = manager()
    const { id } = says(jobs, { type: 'a' }, { type: 'b' }, { type: 'exit', code: 0 })
    await state(jobs, id, 'done')
    expect(jobs.events(id, 1).map((e) => [e.seq, e.event.type])).toEqual([[2, 'b'], [3, 'exit']])
    expect(jobs.events(id, 3)).toEqual([])
    expect(jobs.events(id)).toHaveLength(4)
  })

  it('gives no more events than the limit, from the file and from memory', async () => {
    const jobs = manager()
    const { id } = says(jobs, ...Array.from({ length: 10 }, (_, n) => ({ type: 'e', n })), { type: 'big', text: 'x'.repeat(100) }, { type: 'exit', code: 0 })
    await seen(jobs, id, 'big')
    await state(jobs, id, 'done')
    // Ended, so read from the file; and a server that starts later does the same.
    for (const one of [jobs, manager()]) {
      expect(one.events(id, -1, 3).map((e) => e.seq)).toEqual([0, 1, 2])
      expect(one.events(id, 2, 3).map((e) => e.seq)).toEqual([3, 4, 5])
      expect(one.events(id, 9, 30).map((e) => e.seq)).toEqual([10, 11, 12])
    }
    const live = jobs.start('review', ['idle'], 'b.po')
    await seen(jobs, live.id, 'ready')
    expect(jobs.events(live.id, -1, 1).map((e) => e.event.type)).toEqual(['job'])
  })

  it('tells each subscriber every event once, after the state has taken it in', async () => {
    const jobs = manager()
    const got: Array<[string, number, string, JobInfo['state']]> = []
    const left: JobEvent[] = []
    const leave = jobs.subscribe((_id, e) => left.push(e))
    jobs.subscribe(() => {
      throw new Error('a listener of its own')
    })
    jobs.subscribe((id, e) => got.push([id, e.seq, e.event.type, infoOf(jobs, id).state]))
    leave()
    const { id } = says(jobs, { type: 'exit', code: 0 })
    await state(jobs, id, 'done')
    expect(got).toEqual([
      [id, 0, 'job', 'running'],
      [id, 1, 'exit', 'done'],
    ])
    expect(left).toEqual([])
    expect(errors.map((e) => e.message)).toContain('a listener of its own')
  })

  it('refuses an id it does not know', () => {
    const jobs = manager()
    expect(() => jobs.events('../x')).toThrow('No such job')
    expect(() => jobs.control('../x', 'stop')).toThrow('No such job')
  })

  it('lists the newest job first', async () => {
    const jobs = manager()
    const first = says(jobs, { type: 'exit', code: 0 })
    await wait(2)
    const second = says(jobs, { type: 'exit', code: 0 })
    expect(jobs.list().map((job) => job.id)).toEqual([second.id, first.id])
    expect(jobs.running()).toBe(2)
    await state(jobs, first.id, 'done')
    await state(jobs, second.id, 'done')
  })
})

describe('how a job ended', () => {
  const ends = async (events: Array<Record<string, unknown>>): Promise<JobInfo['state']> => {
    const jobs = manager()
    const { id } = says(jobs, ...events)
    await until(() => expect(infoOf(jobs, id).endedAt).toBeDefined())
    // The same again for a manager that only reads the folder.
    jobs.close()
    expect(infoOf(manager(), id)).toEqual(infoOf(jobs, id))
    return infoOf(jobs, id).state
  }

  it('is failed after an error, or with a code that is not 0', async () => {
    expect(await ends([{ type: 'error', message: 'no' }, { type: 'exit', code: 0 }])).toBe('failed')
    expect(await ends([{ type: 'exit', code: 1 }])).toBe('failed')
  })

  it('is stopped when a stop was heard, whatever the code', async () => {
    expect(await ends([{ type: 'stopping' }, { type: 'exit', code: 0 }])).toBe('stopped')
    expect(await ends([{ type: 'stopping' }, { type: 'exit', code: 3 }])).toBe('stopped')
  })

  it('is stopped when the summary says that the run gave up', async () => {
    expect(await ends([{ type: 'done', summary: { reviewed: 3, pending: 4 } }, { type: 'exit', code: 0 }])).toBe('stopped')
    expect(await ends([{ type: 'done', summary: { stopped: 'three batches failed' } }, { type: 'exit', code: 3 }])).toBe('stopped')
  })

  // `pending` is what a review left, but what a translate set out to do.
  it('is done when a translate names how much it had to do', async () => {
    expect(await ends([{ type: 'done', summary: { translated: 7, pending: 7 } }, { type: 'exit', code: 0 }])).toBe('done')
  })

  it('is lost when its process is gone without an exit line, even after done', async () => {
    expect(await ends([{ type: 'done', summary: { pending: 0 } }])).toBe('lost')
  })

  it('is failed when it never wrote anything', async () => {
    const jobs = manager()
    const { id } = jobs.start('fetch', ['refused'], 'koji')
    await state(jobs, id, 'failed')
    expect(jobs.events(id)).toEqual([])
    expect(jobs.running()).toBe(0)
  })

  it('is not told by one file of several', async () => {
    const jobs = manager()
    const { id } = jobs.start('review', ['idle'], 'two files')
    await seen(jobs, id, 'ready')
    appendFileSync(eventsFile(id), `{"t":1,"type":"done","summary":{"pending":0}}\n{"t":2,"type":"end","item":{},"outcome":{}}\n`)
    await seen(jobs, id, 'end')
    expect(infoOf(jobs, id).state).toBe('running')
  })

  it('throws, and leaves nothing behind, when the program is not there', () => {
    const jobs = manager({ launch: { command: join(dir, 'no-such-node'), args: [] } })
    expect(() => jobs.start('review', [], 'a.po')).toThrow('Could not start')
    expect(jobs.list()).toEqual([])
    expect(readdirSync(dir)).toEqual([])
  })
})

describe('control', () => {
  const starts = (jobs: JobManager, id: string) => types(jobs, id).filter((type) => type === 'batch-start').length

  it('parks the run at the next boundary, and lets it go on', async () => {
    const jobs = manager()
    const { id } = jobs.start('review', ['batches', '40', '30'], 'a.po')
    await seen(jobs, id, 'batch-start')
    jobs.control(id, 'pause')
    await state(jobs, id, 'paused')
    await until(() => expect(types(jobs, id).at(-1)).toBe('batch-done'))
    const parked = starts(jobs, id)
    // Several batches long, and longer than the manager takes to look.
    await wait(500)
    expect(starts(jobs, id)).toBe(parked)
    expect(jobs.running()).toBe(1)

    jobs.control(id, 'resume')
    await state(jobs, id, 'running')
    await until(() => expect(starts(jobs, id)).toBeGreaterThan(parked))
  })

  it('stops a paused run, which ends by itself', async () => {
    const jobs = manager()
    const { id } = jobs.start('review', ['batches', '40', '30'], 'a.po')
    await seen(jobs, id, 'batch-start')
    jobs.control(id, 'pause')
    await state(jobs, id, 'paused')
    jobs.control(id, 'stop')
    expect(infoOf(jobs, id).state).toBe('stopping')
    await state(jobs, id, 'stopped')
    expect(types(jobs, id).slice(-3)).toEqual(['stopping', 'done', 'exit'])
  })

  // The run reads the file about once a second, so a word written over the
  // stop would be the only one it ever saw.
  it('does not write over a stop', async () => {
    const jobs = manager()
    const { id } = jobs.start('review', ['idle'], 'a.po')
    jobs.control(id, 'stop')
    jobs.control(id, 'pause')
    expect(readFileSync(controlFile(id), 'utf8')).toBe('stop')
    expect(infoOf(jobs, id).state).toBe('stopping')
  })

  it('says nothing to a job that has ended', async () => {
    const jobs = manager()
    const { id } = says(jobs, { type: 'exit', code: 0 })
    await state(jobs, id, 'done')
    jobs.control(id, 'stop')
    expect(existsSync(controlFile(id))).toBe(false)
    expect(infoOf(jobs, id).state).toBe('done')
  })

  it('ends a run that ignores the stop, once the grace time is over', async () => {
    const jobs = manager({ stopGraceMs: 400 })
    const { id } = jobs.start('review', ['idle'], 'a.po')
    await seen(jobs, id, 'ready')
    const { pid } = infoOf(jobs, id)
    const asked = performance.now()
    jobs.control(id, 'stop')
    await state(jobs, id, 'stopped')
    expect(performance.now() - asked).toBeGreaterThanOrEqual(400)
    expect(() => process.kill(pid, 0)).toThrow()
    jobs.close()
    expect(infoOf(manager(), id).state).toBe('stopped')
  })

  it.skipIf(process.platform === 'win32')('kills a run that ignores SIGTERM too', async () => {
    const jobs = manager({ stopGraceMs: 0, killAfterMs: 300 })
    const { id } = jobs.start('review', ['stubborn'], 'a.po')
    await seen(jobs, id, 'ready')
    jobs.control(id, 'stop')
    await seen(jobs, id, 'warning')
    await state(jobs, id, 'stopped')
    expect(() => process.kill(infoOf(jobs, id).pid, 0)).toThrow()
  })
})

describe('a stop at the last moment', () => {
  it.skipIf(process.platform === 'win32')('is a clean one when the run ends as its process is looked for', async () => {
    const jobs = manager({ stopGraceMs: 0 })
    const { id } = jobs.start('review', ['idle'], 'a.po')
    await seen(jobs, id, 'ready')
    const before = process.env.PATH
    process.env.PATH = lastWords(id, '{"t":5,"type":"stopping"}\\n{"t":6,"type":"exit","code":0}')
    try {
      jobs.control(id, 'stop')
      await state(jobs, id, 'stopped')
    } finally {
      process.env.PATH = before
    }
    expect(infoOf(jobs, id).endedAt).toBe(6)
    expect(savedJob(id).forced).toBeUndefined()
  })
})

// Root reads whatever the mode says, and Windows has no such modes.
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a job whose events cannot be read', () => {
  /** Makes the file unreadable and then longer, so that there is something to fail on. */
  async function unreadable(jobs: JobManager, line: string): Promise<string> {
    const { id } = jobs.start('review', ['idle'], 'a.po')
    await seen(jobs, id, 'ready')
    const fd = openSync(eventsFile(id), 'a')
    chmodSync(eventsFile(id), 0)
    writeSync(fd, `${line}\n`)
    closeSync(fd)
    await until(() => expect(errors.map((e) => e.message).join()).toContain('EACCES'))
    return id
  }

  it('is still ended when it ignores a stop', async () => {
    const jobs = manager({ stopGraceMs: 300 })
    const id = await unreadable(jobs, '{"t":1,"type":"more"}')
    jobs.control(id, 'stop')
    await state(jobs, id, 'stopped')
    expect(errors).toHaveLength(1)
  })

  it('is shown as lost once its process is gone, but not for good', async () => {
    const jobs = manager()
    const id = await unreadable(jobs, `{"t":${Date.now()},"type":"exit","code":0}`)
    process.kill(infoOf(jobs, id).pid, 'SIGKILL')
    await state(jobs, id, 'lost')
    chmodSync(eventsFile(id), 0o600)
    expect(infoOf(manager(), id).state).toBe('done')
  })

  // N-27: a read can fail for a moment just as a run ends.
  it('is not shown as lost when its last words can be read a moment later (N-27)', async () => {
    const jobs = manager()
    const id = await unreadable(jobs, `{"t":${Date.now()},"type":"exit","code":0}`)
    const told: string[] = []
    jobs.onChange((info) => told.push(info.state))
    process.kill(infoOf(jobs, id).pid, 'SIGKILL')
    await wait(1500)
    expect(infoOf(jobs, id).state).toBe('running')
    expect(jobs.running()).toBe(1)
    chmodSync(eventsFile(id), 0o600)
    await state(jobs, id, 'done')
    expect(told).toEqual(['done'])
  })

  it('is given up at the time it was first missed, also when a later process has its number (N-27)', async () => {
    const first = manager()
    const id = await unreadable(first, '{"t":1,"type":"more"}')
    const { pid } = infoOf(first, id)
    first.close()
    process.kill(pid, 'SIGKILL')
    await until(() => expect(() => process.kill(pid, 0)).toThrow())
    // Alive, and no job.
    writeFileSync(jobFile(id), JSON.stringify({ ...savedJob(id), pid: process.pid }))
    const jobs = manager({ unreadableMs: 600 })
    expect(infoOf(jobs, id).state).toBe('running')
    const seenAt = Date.now()
    await state(jobs, id, 'lost')
    expect(infoOf(jobs, id).endedAt).toBeLessThanOrEqual(seenAt)
  })
})

describe('onChange', () => {
  function told(jobs: JobManager): string[] {
    const got: string[] = []
    jobs.onChange((info) => got.push(info.state))
    return got
  }

  it('tells of the start, a pause, a resume and a stop, once each', async () => {
    const jobs = manager()
    const got = told(jobs)
    const { id } = jobs.start('review', ['batches', '200', '20'], 'a.po')
    expect(got).toEqual(['running'])
    for (const [word, wanted] of [['pause', 'paused'], ['resume', 'running']] as const) {
      jobs.control(id, word)
      await state(jobs, id, wanted)
    }
    jobs.control(id, 'stop')
    expect(got).toEqual(['running', 'paused', 'running', 'stopping'])
    await state(jobs, id, 'stopped')
    expect(got).toEqual(['running', 'paused', 'running', 'stopping', 'stopped'])
  })

  it.each([
    ['done', [{ type: 'exit', code: 0 }]],
    ['failed', [{ type: 'exit', code: 1 }]],
    ['lost', []],
  ])('tells of an end as %s', async (wanted, events) => {
    const jobs = manager()
    const got = told(jobs)
    const { id } = says(jobs, ...events)
    await until(() => expect(infoOf(jobs, id).endedAt).toBeDefined())
    expect(got).toEqual(['running', wanted])
  })

  it('tells of a failure that left no events, and of a forced stop', async () => {
    const jobs = manager({ stopGraceMs: 0 })
    const got = told(jobs)
    const refused = jobs.start('fetch', ['refused'], 'koji')
    await state(jobs, refused.id, 'failed')
    expect(got).toEqual(['running', 'failed'])
    const deaf = jobs.start('review', ['idle'], 'a.po')
    await seen(jobs, deaf.id, 'ready')
    jobs.control(deaf.id, 'stop')
    await state(jobs, deaf.id, 'stopped')
    expect(got.slice(2)).toEqual(['running', 'stopping', 'stopped'])
  })

  it('comes before the event that made the change, and survives a listener that throws', async () => {
    const jobs = manager()
    const got: string[] = []
    jobs.onChange(() => {
      throw new Error('a listener of its own')
    })
    jobs.subscribe((_id, e) => got.push(e.event.type))
    const leave = jobs.onChange((info) => got.push(info.state))
    const { id } = says(jobs, { type: 'exit', code: 0 })
    await state(jobs, id, 'done')
    expect(got).toEqual(['running', 'job', 'done', 'exit'])
    expect(errors.map((e) => e.message)).toEqual(['a listener of its own', 'a listener of its own'])
    leave()
    says(jobs, { type: 'exit', code: 0 })
    expect(got).toHaveLength(4)
  })
})

describe('the events file', () => {
  async function idle(): Promise<{ jobs: JobManager; id: string; append: (text: string | Buffer) => void }> {
    const jobs = manager()
    const { id } = jobs.start('review', ['idle'], 'a.po')
    await seen(jobs, id, 'ready')
    return { jobs, id, append: (text) => appendFileSync(eventsFile(id), text) }
  }

  it('waits for the rest of a line that is not finished', async () => {
    const { jobs, id, append } = await idle()
    // Cut inside the two bytes of the ş.
    const line = Buffer.from('{"t":1,"type":"half","word":"ş"}\n')
    const cut = line.indexOf(0xc5) + 1
    append(Buffer.concat([Buffer.from('{"t":1,"type":"whole"}\n'), line.subarray(0, cut)]))
    await seen(jobs, id, 'whole')
    expect(types(jobs, id)).toEqual(['job', 'ready', 'whole'])
    append(line.subarray(cut))
    await seen(jobs, id, 'half')
    expect(jobs.events(id).at(-1)).toEqual({ seq: 3, event: { t: 1, type: 'half', word: 'ş' } })
    expect(errors).toEqual([])
  })

  it('reports a line that is not an event, and keeps its number', async () => {
    const { jobs, id, append } = await idle()
    append('not json\n[1]\n{"t":1,"type":"after"}\n')
    await seen(jobs, id, 'after')
    expect(jobs.events(id).map((e) => e.seq)).toEqual([0, 1, 4])
    expect(errors).toHaveLength(2)
    expect(errors[0]!.message).toContain(eventsFile(id))
  })

  it('reads a long file in parts, and its end from memory', async () => {
    const { jobs, id, append } = await idle()
    const pad = 'x'.repeat(1000)
    const count = 4000
    append(Array.from({ length: count }, (_, n) => `{"t":1,"type":"filler","n":${n},"pad":"${pad}"}\n`).join(''))
    append('{"t":1,"type":"last"}\n')
    await until(() => expect(jobs.events(id, count).at(-1)?.event.type).toBe('last'))
    const all = jobs.events(id)
    expect(all.map((e) => e.seq)).toEqual(Array.from({ length: count + 3 }, (_, n) => n))

    // A start that cannot be parsed any more: only who reads it notices.
    const fd = openSync(eventsFile(id), 'r+')
    writeSync(fd, '#'.repeat(20), 0)
    closeSync(fd)
    const middle = jobs.events(id, 2000)
    expect(middle[0]!.seq).toBe(2001)
    expect(middle).toEqual(all.slice(2001))

    renameSync(eventsFile(id), `${eventsFile(id)}.away`)
    expect(jobs.events(id, count).map((e) => e.event.type)).toEqual(['filler', 'last'])
  })
})

describe('a server that starts again', () => {
  it('follows a job that still runs, with the same numbers and each event once', async () => {
    const first = manager()
    const { id } = first.start('review', ['batches', '12', '100'], 'a.po')
    await seen(first, id, 'batch-done')
    first.close()
    const before = first.events(id)

    const second = manager()
    expect(infoOf(second, id)).toMatchObject({ state: 'running', kind: 'review', title: 'a.po', runIds: [7] })
    expect(second.running()).toBe(1)
    const got = second.events(id)
    expect(got.slice(0, before.length)).toEqual(before)
    second.subscribe((_id, e) => got.push(e))
    await state(second, id, 'done')
    expect(got.map((e) => e.seq)).toEqual(got.map((_, i) => i))
    expect(got).toEqual(second.events(id))
    expect(got.filter((e) => e.event.type === 'batch-done')).toHaveLength(12)
  })

  it('finds the run going on after the process that started it is gone', async () => {
    const script = join(dir, '..', 'server.ts')
    writeFileSync(
      script,
      `import { createJobManager } from ${JSON.stringify(resolve('src/serve/jobs.ts'))}
       const jobs = createJobManager(${JSON.stringify({ dir, launch })})
       console.log(jobs.start('review', ['batches', '10', '100'], 'a.po').id)
       process.exit()`,
    )
    const server = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), script], { encoding: 'utf8' })
    const id = server.stdout.trim()
    const jobs = manager()
    expect(infoOf(jobs, id).state).toBe('running')
    await state(jobs, id, 'done')
    expect(types(jobs, id).filter((type) => type === 'batch-done')).toHaveLength(10)
  })

  it('shows what ended while no server was there', async () => {
    const first = manager()
    const done = first.start('review', ['batches', '1', '50'], 'a.po')
    const lost = first.start('review', ['idle'], 'b.po')
    await seen(first, lost.id, 'ready')
    const { pid } = infoOf(first, lost.id)
    first.close()
    process.kill(pid, 'SIGKILL')
    await until(() => expect(() => process.kill(pid, 0)).toThrow())
    await until(() => expect(readFileSync(eventsFile(done.id), 'utf8')).toContain('"exit"'))

    const second = manager()
    expect(infoOf(second, done.id)).toMatchObject({ state: 'done', runIds: [7] })
    expect(infoOf(second, lost.id).state).toBe('lost')
    expect(infoOf(second, lost.id).endedAt).toBeDefined()
    expect(second.running()).toBe(0)
  })

  it('does not take another process with the same number for the job', async () => {
    const first = manager()
    const { id } = first.start('review', ['idle'], 'a.po')
    await seen(first, id, 'ready')
    const { pid } = infoOf(first, id)
    first.close()
    process.kill(pid, 'SIGKILL')
    // This process is alive, and is no job.
    const events = readFileSync(eventsFile(id), 'utf8').replace(`"pid":${pid}`, `"pid":${process.pid}`)
    writeFileSync(eventsFile(id), events)
    expect(infoOf(manager({ stopGraceMs: 0 }), id).state).toBe('lost')
  })

  // The time since the computer started and the wall clock drift apart, so
  // only the command line decides where it can be read.
  it('follows a live job that seems older than the start of the computer', async () => {
    const { id } = await leftAlone()
    writeFileSync(jobFile(id), JSON.stringify({ ...savedJob(id), startedAt: 1 }))
    expect(infoOf(manager(), id).state).toBe('running')
  })

  it.skipIf(process.platform === 'win32')('goes by the start of the computer when no command line can be read', async () => {
    const { id } = await leftAlone()
    withPath(join(dir, 'no-programs'), () => {
      const jobs = manager()
      expect(infoOf(jobs, id).state).toBe('running')
      jobs.close()
      writeFileSync(jobFile(id), JSON.stringify({ ...savedJob(id), startedAt: 1 }))
      expect(infoOf(manager(), id).state).toBe('lost')
    })
  })

  it.skipIf(process.platform === 'win32')('hears the last words of a run that ends while it is looked for', async () => {
    const { id } = await leftAlone()
    withPath(lastWords(id, `{"t":${Date.now()},"type":"exit","code":0}`), () => expect(infoOf(manager(), id).state).toBe('done'))
  })

  it('still ends a run that ignores a stop from before', async () => {
    const first = manager()
    const { id } = first.start('review', ['idle'], 'a.po')
    await seen(first, id, 'ready')
    first.control(id, 'stop')
    first.close()
    const second = manager({ stopGraceMs: 300 })
    await state(second, id, 'stopped')
  })

  it('passes over a folder it cannot read, and says so', () => {
    const broken = 'a'.repeat(16)
    mkdirSync(join(dir, broken), { recursive: true })
    writeFileSync(jobFile(broken), '{')
    mkdirSync(join(dir, 'notes'))
    expect(manager().list()).toEqual([])
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toContain(broken)
  })
})

describe('the files a job has', () => {
  it('are its own until it ends, also for the next server', async () => {
    const first = manager()
    const { id } = first.start('review', ['idle'], 'a.po', ['/x/a.po', '/x/b.po'])
    expect(first.holderOf('/x/b.po')?.id).toBe(id)
    expect(first.holderOf('/x/c.po')).toBeUndefined()
    await seen(first, id, 'ready')
    first.close()
    const second = manager({ stopGraceMs: 50 })
    expect(second.holderOf('/x/a.po')).toMatchObject({ id, state: 'running' })
    second.control(id, 'stop')
    expect(second.holderOf('/x/a.po')).toMatchObject({ state: 'stopping' })
    await state(second, id, 'stopped')
    expect(second.holderOf('/x/a.po')).toBeUndefined()
    // What it worked on stays known, to do it once more.
    expect(second.pathsOf(id)).toEqual(['/x/a.po', '/x/b.po'])
    expect(second.pathsOf('nope')).toEqual([])
  })
})

describe('old jobs', () => {
  it('are removed once ended, and never while they run', async () => {
    const first = manager()
    const ended = says(first, { type: 'exit', code: 0 })
    const going = first.start('review', ['idle'], 'b.po')
    await state(first, ended.id, 'done')
    await seen(first, going.id, 'ready')
    first.close()
    mkdirSync(join(dir, 'notes'))

    expect(manager().list()).toHaveLength(2)
    await wait(5)
    const second = manager({ pruneAfterMs: 1 })
    expect(second.list().map((job) => job.id)).toEqual([going.id])
    expect(readdirSync(dir).sort()).toEqual([going.id, 'notes'].sort())
  })
})

describe('a server that stops', () => {
  it('starts no job while it closes, and still follows the others', async () => {
    const jobs = manager()
    const { id } = jobs.start('review', ['batches', '3', '50'], 'a.po')
    jobs.closing()
    expect(() => jobs.start('review', ['batches', '1', '1'], 'b.po')).toThrow('stopping')
    expect(jobs.list()).toHaveLength(1)
    await state(jobs, id, 'done')
  })

  it('leaves the run going, and tells nobody any more', async () => {
    const jobs = manager()
    const got: JobEvent[] = []
    const { id } = jobs.start('review', ['batches', '3', '50'], 'a.po')
    await seen(jobs, id, 'batch-start')
    jobs.subscribe((_id, e) => got.push(e))
    jobs.close()
    expect(() => jobs.start('review', ['batches', '1', '1'], 'b.po')).toThrow('stopping')
    await until(() => expect(readFileSync(eventsFile(id), 'utf8')).toContain('"exit"'))
    expect(got).toEqual([])
  })
})

describe('the real command', () => {
  it('finds its own entry, from source and built', () => {
    expect(cliLaunch('/app/dist/serve/jobs.js')).toEqual({ command: process.execPath, args: [resolve('/app/dist/bin.js')] })
    const source = cliLaunch()
    expect(source.args.at(-1)).toBe(resolve('src/bin.ts'))
    expect(source.args).toHaveLength(2)
  })

  it.each([
    ['review', ['--no-ai']],
    ['translate', ['--draft-engine=none']],
  ] as const)('does a %s as a job', async (kind, flags) => {
    const db = openDb(dbFile())
    replaceGlossary(db, 'tr', [{ locale: 'tr', sourceTerm: 'form', translation: 'form', partOfSpeech: 'noun' }])
    db.close()
    const file = join(dir, '..', 'sample.po')
    mkdirSync(dir, { recursive: true })
    copyFileSync(resolve('test/fixtures/po/sample.po'), file)
    const jobs = createJobManager({ dir, onError: (err) => errors.push(err) })
    managers.push(jobs)
    const { id } = jobs.start(kind, [file, ...flags, '--locale=tr'], 'sample.po')
    await until(() => expect(infoOf(jobs, id).endedAt).toBeDefined())
    expect(jobs.events(id).filter((e) => e.event.type === 'error')).toEqual([])
    expect(infoOf(jobs, id)).toMatchObject({ state: 'done', runIds: [expect.any(Number)] })
    expect(types(jobs, id).at(-1)).toBe('exit')
    expect(errors).toEqual([])
  })
})
