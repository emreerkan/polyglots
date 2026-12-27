import { chmodSync, existsSync, openSync, closeSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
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
