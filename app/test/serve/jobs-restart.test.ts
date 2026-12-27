import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createJobManager, type JobEvent } from '../../src/serve/jobs.js'
import { wait } from './helpers.js'
import { dir, errors, eventsFile, infoOf, jobFile, lastWords, launch, leftAlone, manager, savedJob, says, seen, state, types, until, withPath } from './job-helpers.js'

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

describe('without a word about how long', () => {
  it('keeps an ended job for 14 days', async () => {
    const first = manager()
    const [young, old] = [says(first, { type: 'exit', code: 0 }), says(first, { type: 'exit', code: 0 })]
    for (const { id } of [young, old]) await state(first, id, 'done')
    const day = 24 * 60 * 60_000
    for (const [{ id }, days] of [[young, 13.9], [old, 14.1]] as const) {
      writeFileSync(jobFile(id), JSON.stringify({ ...savedJob(id), endedAt: Date.now() - days * day }))
    }
    expect(manager().list().map((job) => job.id)).toEqual([young.id])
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
