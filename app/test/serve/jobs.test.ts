import { appendFileSync, copyFileSync, mkdirSync, openSync, closeSync, readdirSync, realpathSync, renameSync, statSync, writeSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dbFile } from '../../src/paths.js'
import { cliLaunch, createJobManager, type JobEvent, type JobInfo, type JobManager } from '../../src/serve/jobs.js'
import { openDb, replaceGlossary } from '../../src/storage/index.js'
import { wait } from './helpers.js'
import { controlFile, dir, errors, eventsFile, infoOf, manager, managers, savedJob, says, seen, state, types, until } from './job-helpers.js'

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

  // The events hold translations that may not be public yet.
  it.skipIf(process.platform === 'win32')('has a folder that only this person can open, in one that is so too', () => {
    const { id } = says(manager(), { type: 'exit', code: 0 })
    for (const folder of [dir, join(dir, id)]) expect(statSync(folder).mode & 0o777).toBe(0o700)
  })

  // A fetch saves where it runs, and a server runs wherever it was started.
  it('runs in the folder it is given', async () => {
    const jobs = manager()
    mkdirSync(dir)
    const { id } = jobs.start('fetch', ['where'], 'koji', { cwd: dir })
    await seen(jobs, id, 'where')
    expect(jobs.events(id).at(-1)!.event.cwd).toBe(realpathSync(dir))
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

  it('is stopped when the summary says that something is left, and not that the run gave up', async () => {
    expect(await ends([{ type: 'done', summary: { reviewed: 3, pending: 4 } }, { type: 'exit', code: 0 }])).toBe('stopped')
    expect(await ends([{ type: 'done', summary: { stopped: 'stopped before batch 2' } }, { type: 'exit', code: 3 }])).toBe('stopped')
  })

  // As a batch ends that found the agent signed out: src/cli/batch.ts.
  it('is failed when the agent refused, though the batch stopped itself', async () => {
    const item = { input: 'a.po', file: '/a.po' }
    expect(
      await ends([
        { type: 'item-end', item, outcome: { file: '/a.po', state: 'stopped', reason: 'signed out' } },
        { type: 'error', message: 'signed out', item },
        { type: 'stopping', cause: 'refused' },
        { type: 'exit', code: 1 },
      ]),
    ).toBe('failed')
  })

  // The page shows it in the list of runs, and only a failure has one.
  it('is kept with the reason of a failure, which is the one before the agent refused', async () => {
    const reasonOf = async (...events: Array<Record<string, unknown>>) => {
      const jobs = manager()
      const { id } = says(jobs, ...events)
      await until(() => expect(infoOf(jobs, id).endedAt).toBeDefined())
      jobs.close()
      return infoOf(manager(), id).reason
    }
    const error = (message: unknown) => ({ type: 'error', message })
    expect(await reasonOf(error('one'), error('two'), { type: 'exit', code: 1 })).toBe('two')
    expect(await reasonOf(error('signed out'), { type: 'stopping', cause: 'refused' }, error('later'), { type: 'exit', code: 1 })).toBe('signed out')
    // An error can hold all that an agent has printed.
    expect(await reasonOf(error('\n  \r\n  Claude gave up.  \r\n/Users/me/a.po\n{"raw":1}'), { type: 'exit', code: 1 })).toBe('Claude gave up.')
    expect(await reasonOf(error('x'.repeat(5000)), { type: 'exit', code: 1 })).toBe(`${'x'.repeat(300)}…`)
    // Masked first and cut then: half a key is no shape that a mask knows.
    const key = 'sk-proj-Ab12Cd34Ef56Gh78Ij90'
    expect(await reasonOf(error(`${'x'.repeat(290)} ${key}`), { type: 'exit', code: 1 })).toBe(`${'x'.repeat(290)} [redacted…`)
    expect(await reasonOf(error("open '/srv/jane doe/a.po'"), { type: 'exit', code: 1 })).toBe("open 'a.po'")
    expect(await reasonOf({ type: 'stopping', cause: 'failed', message: `3 batches failed in a row: ${key}` }, { type: 'exit', code: 1 })).toBe('3 batches failed in a row: [redacted]')
    expect(await reasonOf(error('one'), error(' \n '), { type: 'exit', code: 1 })).toBe('one')
    expect(await reasonOf(error({ no: 'words' }), { type: 'exit', code: 1 })).toBeUndefined()
    expect(await reasonOf(error('one file'), { type: 'stopping' }, { type: 'exit', code: 3 })).toBeUndefined()
  })

  describe('that gave up by itself after failed batches', () => {
    const why = '3 batches failed in a row: Usage limit reached.'
    const gaveUp = { type: 'stopping', at: 1, cause: 'failed', message: why }
    const review = { type: 'done', summary: { reviewed: 9, pending: 4, failed: why } }
    const item = { input: 'koji', file: '/koji.po' }

    it.each<[string, Array<Record<string, unknown>>]>([
      ['a review', [gaveUp, review, { type: 'exit', code: 1 }]],
      ['a translate', [gaveUp, { type: 'done', summary: { translated: 1, failed: why } }, { type: 'exit', code: 1 }]],
      ['one project of a fetch, after which the others went on', [
        { ...gaveUp, item }, { ...review, item }, { type: 'item-end', item, outcome: { state: 'done', summary: review.summary } },
        { type: 'item-end', item: { input: 'b', file: '/b.po' }, outcome: { state: 'done', summary: { reviewed: 1, pending: 0 } } }, { type: 'batch-end', tally: { failed: 1, stopped: 0 } }, { type: 'exit', code: 1 },
      ]],
    ])('is failed with the reason: %s', async (_, events) => {
      const jobs = manager()
      const { id } = says(jobs, ...events)
      await until(() => expect(infoOf(jobs, id).endedAt).toBeDefined())
      expect(infoOf(jobs, id)).toMatchObject({ state: 'failed', reason: why })
    })

    it('does not have the whole run stop while the other projects go on', async () => {
      const jobs = manager()
      const { id } = jobs.start('fetch', ['idle'], 'two')
      await seen(jobs, id, 'ready')
      appendFileSync(eventsFile(id), `${JSON.stringify({ t: 1, ...gaveUp, item })}\n`)
      await seen(jobs, id, 'stopping')
      expect(infoOf(jobs, id).state).toBe('running')
    })

    // The run looks for a word once a second, and had ended before it did.
    it('is failed all the same when it never heard the stop', async () => {
      const jobs = manager()
      const { id } = jobs.start('review', ['idle'], 'a.po')
      await seen(jobs, id, 'ready')
      jobs.control(id, 'stop')
      appendFileSync(eventsFile(id), [gaveUp, review, { type: 'exit', code: 1 }].map((e) => `${JSON.stringify({ t: 1, ...e })}\n`).join(''))
      await until(() => expect(infoOf(jobs, id).endedAt).toBeDefined())
      expect(infoOf(jobs, id)).toMatchObject({ state: 'failed', reason: why })
    })

    // Its row in jobs.db says failed by then: the run tells of it after that.
    it('is failed when it was ended before its last word, and one with other files stopped', async () => {
      const jobs = manager()
      const endOne = async (event: Record<string, unknown>) => {
        const { id } = jobs.start('review', ['idle'], 'a.po')
        await seen(jobs, id, 'ready')
        appendFileSync(eventsFile(id), `${JSON.stringify({ t: 1, ...event })}\n`)
        await seen(jobs, id, 'stopping')
        jobs.control(id, 'end')
        await until(() => expect(infoOf(jobs, id).endedAt).toBeDefined())
        return infoOf(jobs, id)
      }
      expect(await endOne(gaveUp)).toMatchObject({ state: 'failed', reason: why })
      expect((await endOne({ ...gaveUp, item })).state).toBe('stopped')
    })

    it('is stopped when the person stopped it then, with work left', async () => {
      expect(await ends([{ ...gaveUp, item }, { ...review, item }, { type: 'stopping', at: 2 }, { type: 'item-end', item: {}, outcome: { state: 'stopped' } }, { type: 'exit', code: 1 }])).toBe('stopped')
    })
  })

  it('is stopped when the person had asked for that before the agent refused', async () => {
    expect(await ends([{ type: 'stopping' }, { type: 'item-end', item: {}, outcome: { state: 'stopped', reason: 'signed out' } }, { type: 'error', message: 'signed out' }, { type: 'exit', code: 1 }])).toBe('stopped')
  })

  describe('with a stop that came in its last batch', () => {
    const stopping = { type: 'stopping' }
    const done = (summary: Record<string, unknown>) => ({ type: 'done', summary })
    const itemEnd = (state: string) => ({ type: 'item-end', item: {}, outcome: { state } })
    it.each<[string, JobInfo['state'], Array<Record<string, unknown>>]>([
      ['a review', 'done', [stopping, done({ reviewed: 3, pending: 0 }), { type: 'exit', code: 0 }]],
      ['a translate', 'done', [stopping, done({ translated: 7, pending: 7 }), { type: 'exit', code: 0 }]],
      ['a batch', 'done', [stopping, done({ reviewed: 3, pending: 0 }), itemEnd('done'), { type: 'batch-end', tally: { stopped: 0 } }, { type: 'exit', code: 0 }]],
      ['a batch with a file that failed', 'failed', [stopping, itemEnd('failed'), { type: 'exit', code: 1 }]],
      ['a review with entries left', 'stopped', [stopping, done({ reviewed: 3, pending: 2 }), { type: 'exit', code: 0 }]],
      ['a batch with a file left', 'stopped', [stopping, done({ reviewed: 3, pending: 0 }), itemEnd('done'), itemEnd('stopped'), { type: 'exit', code: 3 }]],
      ['a fetch with a project left that never came to the batch', 'stopped', [stopping, itemEnd('done'), { type: 'batch-end', tally: { stopped: 1 } }, { type: 'exit', code: 3 }]],
      // Which says of the files it did not start only that it stopped.
      ['a translate of several files with one left', 'stopped', [stopping, done({ translated: 7 }), { type: 'exit', code: 3 }]],
    ])('is told by whether anything is left: %s is %s', async (_, wanted, events) => {
      expect(await ends(events)).toBe(wanted)
    })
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
    appendFileSync(eventsFile(id), `{"t":1,"type":"done","summary":{"pending":0}}\n{"t":2,"type":"item-end","item":{},"outcome":{}}\n`)
    await seen(jobs, id, 'item-end')
    expect(infoOf(jobs, id).state).toBe('running')
  })

  it('throws, and leaves nothing behind, when the program is not there', () => {
    const jobs = manager({ launch: { command: join(dir, 'no-such-node'), args: [] } })
    expect(() => jobs.start('review', [], 'a.po')).toThrow('Could not start')
    expect(jobs.list()).toEqual([])
    expect(readdirSync(dir)).toEqual([])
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

  // What a run writes after a write that failed, whether or not a part of the
  // line had arrived.
  it('passes over an empty line without a word', async () => {
    const { jobs, id, append } = await idle()
    append('\n{"t":1,"type":"after"}\n')
    await seen(jobs, id, 'after')
    expect(jobs.events(id).map((e) => e.seq)).toEqual([0, 1, 3])
    expect(errors).toEqual([])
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

describe('the files a job has', () => {
  it('are its own until it ends, also for the next server', async () => {
    const first = manager()
    const { id } = first.start('review', ['idle'], 'a.po', { files: ['/x/a.po', '/x/b.po'], writes: ['/x/a-repaired.po'] })
    expect(first.holderOf('/x/b.po')?.id).toBe(id)
    expect(first.holderOf('/x/c.po')).toBeUndefined()
    await seen(first, id, 'ready')
    first.close()
    const second = manager({ stopGraceMs: 50 })
    expect(second.holderOf('/x/a.po')).toMatchObject({ id, state: 'running' })
    expect(second.holderOf('/x/a-repaired.po')?.id).toBe(id)
    second.control(id, 'stop')
    expect(second.holderOf('/x/a.po')).toMatchObject({ state: 'stopping' })
    await state(second, id, 'stopped')
    expect(second.holderOf('/x/a.po')).toBeUndefined()
    expect(second.holderOf('/x/a-repaired.po')).toBeUndefined()
    // What it worked on stays known, to do it once more. Not what it wrote.
    expect(second.pathsOf(id)).toEqual(['/x/a.po', '/x/b.po'])
    expect(second.pathsOf('nope')).toEqual([])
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
    // As the API starts it: from a folder that is not this one.
    const { id } = jobs.start(kind, [file, ...flags, '--locale=tr'], 'sample.po', { cwd: dir })
    await until(() => expect(infoOf(jobs, id).endedAt).toBeDefined())
    expect(jobs.events(id).filter((e) => e.event.type === 'error')).toEqual([])
    expect(infoOf(jobs, id)).toMatchObject({ state: 'done', runIds: [expect.any(Number)] })
    expect(types(jobs, id).at(-1)).toBe('exit')
    expect(errors).toEqual([])
  })
})
