import { appendFileSync, chmodSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, rmdirSync, writeFileSync, writeSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { providerSpec, PROVIDERS } from '../../src/agent/providers.js'
import { openJobsDb } from '../../src/jobs/db.js'
import { finishRun, getRun, reapAbandonedRuns, startRun } from '../../src/jobs/runs.js'
import { type JobManager } from '../../src/serve/jobs.js'
import { wait } from './helpers.js'
import { controlFile, errors, eventsFile, infoOf, jobFile, lastWords, manager, savedJob, says, seen, state, types, until } from './job-helpers.js'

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

const isThere = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

describe('how long a stop waits', () => {
  afterEach(() => void vi.useRealTimers())

  // A batch is paid for, and the agent asked for it is given its time twice.
  it.each([...PROVIDERS, undefined])('is two answers of the agent and some more, when it is %s', async (provider) => {
    const answerMs = provider === undefined ? Math.max(...PROVIDERS.map((name) => providerSpec(name).defaultTimeoutMs)) : providerSpec(provider).defaultTimeoutMs
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const jobs = manager()
    const { id } = jobs.start('review', ['idle'], 'a.po')
    await seen(jobs, id, 'ready')
    // As a stop while the run still starts, before it has said who reviews.
    jobs.control(id, 'stop')
    if (provider !== undefined) appendFileSync(eventsFile(id), `{"t":1,"type":"run","id":7,"file":"a.po","provider":"${provider}"}\n`)
    vi.advanceTimersByTime(2 * answerMs)
    const { pid, state: now } = infoOf(jobs, id)
    expect(now).toBe('stopping')
    // Long enough for a signal to arrive, had there been one.
    await wait(200)
    expect(isThere(pid)).toBe(true)
    vi.advanceTimersByTime(6 * 60_000)
    await state(jobs, id, 'stopped')
  })

  // N-64: with no agent there is no answer to wait for.
  it('is only the time for the rest when no agent is asked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const jobs = manager()
    const { id } = jobs.start('review', ['idle'], 'a.po')
    await seen(jobs, id, 'ready')
    appendFileSync(eventsFile(id), '{"t":1,"type":"run","id":7,"file":"a.po","provider":"rules"}\n')
    jobs.control(id, 'stop')
    vi.advanceTimersByTime(4 * 60_000)
    await wait(200)
    expect(isThere(infoOf(jobs, id).pid)).toBe(true)
    vi.advanceTimersByTime(2 * 60_000)
    await state(jobs, id, 'stopped')
  })

  // N-64: a batch of a translate is drafted, and then reviewed up to twice.
  it('begins again with each long call of a translate batch', async () => {
    const longest = 2 * Math.max(...PROVIDERS.map((name) => providerSpec(name).defaultTimeoutMs))
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const jobs = manager()
    const { id } = jobs.start('translate', ['idle'], 'a.po')
    await seen(jobs, id, 'ready')
    jobs.control(id, 'stop')
    for (const phase of ['drafting', 'reviewing', 'drafting', 'reviewing']) {
      vi.advanceTimersByTime(longest)
      appendFileSync(eventsFile(id), `{"t":1,"type":"batch-phase","index":1,"phase":"${phase}","at":1}\n`)
      vi.advanceTimersByTime(1000)
    }
    await wait(200)
    expect(isThere(infoOf(jobs, id).pid)).toBe(true)
    vi.advanceTimersByTime(longest + 6 * 60_000)
    await state(jobs, id, 'stopped')
  })

  // Node's clocks go on in a computer that sleeps, and the agent does not.
  it('does not count the time that the computer sleeps', async () => {
    const jobs = manager()
    const { id } = jobs.start('review', ['idle'], 'a.po')
    await seen(jobs, id, 'ready')
    jobs.control(id, 'stop')
    const now = performance.now.bind(performance)
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + 10 * 60 * 60_000)
    try {
      await wait(800)
    } finally {
      clock.mockRestore()
    }
    expect(infoOf(jobs, id).state).toBe('stopping')
    expect(isThere(infoOf(jobs, id).pid)).toBe(true)
  })
})

describe('end', () => {
  it('ends a run at once, whether it was told to stop before or not', async () => {
    const jobs = manager()
    const asked = jobs.start('review', ['idle'], 'a.po')
    const not = jobs.start('review', ['idle'], 'b.po')
    for (const { id } of [asked, not]) await seen(jobs, id, 'ready')
    jobs.control(asked.id, 'stop')
    for (const { id } of [asked, not]) {
      jobs.control(id, 'end')
      expect(infoOf(jobs, id).state).toBe('stopping')
      await state(jobs, id, 'stopped')
      expect(isThere(infoOf(jobs, id).pid)).toBe(false)
    }
  })

  // The other files of the batch go on after it, which can take long, and
  // whoever does not wait for them has still to be told what to put right.
  it('leaves a run that had given up by itself failed, with the reason, for the next server too', async () => {
    const jobs = manager()
    const { id } = jobs.start('fetch', ['idle'], 'koji')
    await seen(jobs, id, 'ready')
    appendFileSync(eventsFile(id), `{"t":1,"type":"error","message":"Claude is not signed in."}\n{"t":2,"type":"stopping","cause":"refused"}\n`)
    await state(jobs, id, 'stopping')
    jobs.control(id, 'end')
    await until(() => expect(infoOf(jobs, id).endedAt).toBeDefined())
    expect(infoOf(jobs, id)).toMatchObject({ state: 'failed', reason: 'Claude is not signed in.' })
    jobs.close()
    expect(infoOf(manager(), id)).toMatchObject({ state: 'failed', reason: 'Claude is not signed in.' })
  })

  it('is not taken back by a word after it, and is kept for the next server', async () => {
    const first = manager()
    const { id } = first.start('review', ['idle'], 'a.po')
    await seen(first, id, 'ready')
    first.control(id, 'end')
    for (const word of ['stop', 'resume'] as const) first.control(id, word)
    expect(readFileSync(controlFile(id), 'utf8')).toBe('end')
    first.close()
    await state(manager(), id, 'stopped')
  })
})

describe('a word that cannot be written', () => {
  // A folder in its place, for the disk that is full.
  async function deaf(jobs: JobManager, behaviour: string[]): Promise<string> {
    const { id } = jobs.start('review', behaviour, 'a.po')
    await until(() => expect(types(jobs, id).length).toBeGreaterThan(1))
    mkdirSync(controlFile(id))
    return id
  }

  it.each(['stop', 'end'] as const)('still ends the run when it is %s, and is reported', async (word) => {
    const jobs = manager({ stopGraceMs: 400 })
    const id = await deaf(jobs, ['idle'])
    jobs.control(id, word)
    expect(infoOf(jobs, id).state).toBe('stopping')
    await state(jobs, id, 'stopped')
    expect(errors.map((e) => e.message)).toEqual([expect.stringContaining('EISDIR')])
  })

  // Else a run would be paid for until the wait is over.
  it('is written again until the run can read it', async () => {
    const jobs = manager()
    const id = await deaf(jobs, ['batches', '400', '30'])
    jobs.control(id, 'stop')
    await wait(600)
    rmdirSync(controlFile(id))
    await state(jobs, id, 'stopped')
    // By itself: a run that is ended by force has no last line.
    expect(types(jobs, id)).toContain('stopping')
    expect(types(jobs, id).at(-1)).toBe('exit')
  })

  it('is said to whoever asked when it is a pause, which changes nothing', async () => {
    const jobs = manager()
    const id = await deaf(jobs, ['idle'])
    expect(() => jobs.control(id, 'pause')).toThrow('EISDIR')
    expect(infoOf(jobs, id).state).toBe('running')
  })
})

describe('a run that is ended by force', () => {
  // `stats` counts what the reaper finds beside the crashes.
  it('is in jobs.db as stopped, and no other run is', async () => {
    const jobs = manager({ stopGraceMs: 0, killAfterMs: 0 })
    const { id } = jobs.start('review', ['stubborn'], 'a.po')
    await seen(jobs, id, 'ready')
    const db = openJobsDb()
    try {
      const { pid } = infoOf(jobs, id)
      const run = (of: number): number => {
        const row = startRun(db, { file: '/a.po', command: 'review', locale: 'tr', nplurals: 2, batchSize: 25, engine: 'claude' })
        db.prepare('UPDATE run SET pid = ? WHERE id = ?').run(of, row)
        return row
      }
      const [done, going, notTold, elsewhere] = [run(pid), run(pid), run(pid), run(process.pid)]
      finishRun(db, done!, { entries: 1, flagged: 0, repaired: 0, unreviewed: 0, approvable: 1, byCategory: {} })
      for (const row of [done, going, elsewhere]) appendFileSync(eventsFile(id), `{"t":1,"type":"run","id":${row},"file":"/a.po"}\n`)
      jobs.control(id, 'stop')
      await state(jobs, id, 'stopped')
      expect(getRun(db, going!)).toMatchObject({ state: 'stopped', ending: 'stopped' })
      expect(getRun(db, done!)!.state).toBe('done')
      expect(getRun(db, elsewhere!)!.state).toBe('running')
      reapAbandonedRuns(db)
      expect(getRun(db, going!)!.ending).toBe('stopped')
      expect(getRun(db, notTold!)!.ending).toBe('abandoned')
    } finally {
      db.close()
    }
    expect(errors).toEqual([])
  })

  // The agents are what is paid for.
  it.skipIf(process.platform === 'win32')('takes the processes with it that it started', async () => {
    const jobs = manager({ stopGraceMs: 0, killAfterMs: 0 })
    const { id } = jobs.start('review', ['family'], 'a.po')
    await seen(jobs, id, 'ready')
    const agent = jobs.events(id).find((e) => e.event.type === 'agent')!.event.pid as number
    try {
      expect(isThere(agent)).toBe(true)
      jobs.control(id, 'stop')
      await state(jobs, id, 'stopped')
      await until(() => expect(isThere(agent)).toBe(false))
    } finally {
      if (isThere(agent)) process.kill(agent, 'SIGKILL')
    }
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
