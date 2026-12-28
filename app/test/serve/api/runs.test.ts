import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveConfig } from '../../../src/config.js'
import { openJobsDb } from '../../../src/jobs/db.js'
import { endRun, startRun } from '../../../src/jobs/runs.js'
import { createTemplate, fillTemplate, loadTemplates, replyCaution, saveTemplate } from '../../../src/reply/templates.js'
import { buildReport } from '../../../src/review/message.js'
import type { FileInfo } from '../../../src/serve/api-types.js'
import { ApiError } from '../../../src/serve/router.js'
import type { Services } from '../../../src/serve/services.js'
import type { ReviewSummary } from '../../../src/types.js'
import { reviewSummaryOf, summaryOf } from '../../tui/helpers.js'
import { send } from '../helpers.js'
import { fakeJobs, fakeServices, startApi, type Api, type FakeJobs } from '../services.js'

let folder: string
let jobs: FakeJobs
let api: Api
let errors: Error[]
let services: Services

beforeEach(async () => {
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'polyglots-runs-')))
  saveConfig({ fetchDir: folder, wporgUsername: 'reviewer' })
  jobs = fakeJobs()
  errors = []
  services = fakeServices({ jobs })
  api = await startApi(services, (err) => errors.push(err))
})
afterEach(async () => {
  await api.server.close()
  rmSync(folder, { recursive: true, force: true })
})

async function idOf(name: string): Promise<string> {
  writeFileSync(join(folder, name), 'x')
  return ((await api.get('/api/files')).value as FileInfo[]).find((file) => file.name === name)!.id
}

describe('POST /api/runs', () => {
  it('reviews a file by its id, with the flags that were chosen', async () => {
    const fileId = await idOf('a.po')
    const { status, value } = await api.post('/api/runs', { kind: 'review', fileId })
    expect(status).toBe(200)
    expect(value).toMatchObject({ id: 'job1', kind: 'review', title: 'a.po', state: 'running' })
    jobs.change('job1', { state: 'done', endedAt: 1 })
    await api.post('/api/runs', { kind: 'review', fileId, noAi: true, fresh: true })
    jobs.change('job2', { state: 'done', endedAt: 1 })
    await api.post('/api/runs', { kind: 'review', fileId, noAi: false, fresh: false })
    const file = join(folder, 'a.po')
    expect(jobs.started.map(({ args }) => args)).toEqual([[file], [file, '--no-ai', '--fresh'], [file]])
  })

  // A flag among the arguments would be obeyed.
  it('gives the command line nothing that the page wrote', async () => {
    const fileId = await idOf('--debug.po')
    await api.post('/api/runs', { kind: 'review', fileId, args: ['--debug'], title: 'x', outDir: '/tmp', '--': 1 })
    expect(jobs.started).toEqual([{ kind: 'review', args: [join(folder, '--debug.po')], title: '--debug.po', cwd: folder }])
    for (const body of [{ noAi: '--debug' }, { fresh: 1 }, { noAi: ['--debug'] }]) {
      expect((await api.post('/api/runs', { kind: 'review', fileId, ...body })).status).toBe(400)
    }
    expect(jobs.started).toHaveLength(1)
  })

  it.each([undefined, null, 'x', {}, [], { kind: 'constructor' }, { kind: '__proto__' }, { kind: ['review'] }, { kind: 'serve' }])('answers 400 to %j', async (body) => {
    expect((await api.post('/api/runs', body)).status).toBe(400)
    expect(jobs.started).toEqual([])
  })

  it('reviews only a .po file', async () => {
    const { value } = await send(api.port, '/api/files?name=a.csv', {
      method: 'POST',
      headers: { ...api.headers, origin: `http://127.0.0.1:${api.port}`, 'content-type': 'application/octet-stream' },
      body: 'x',
    }).then((res) => ({ value: JSON.parse(res.body) as FileInfo }))
    expect((await api.post('/api/runs', { kind: 'review', fileId: value.id })).status).toBe(400)
  })
})

describe('the files of a run', () => {
  it('have their ids in every answer about it, and are the ones that a run starts with', async () => {
    const fileId = await idOf('a.po')
    const started = (await api.post('/api/runs', { kind: 'review', fileId })).value
    const files = [{ id: fileId, name: 'a.po' }]
    expect(started.files).toEqual(files)
    expect((await api.get('/api/runs')).value[0].files).toEqual(files)
    expect((await api.get('/api/runs/job1')).value.job.files).toEqual(files)
    expect((await api.post('/api/runs/job1/control', { word: 'stop' })).value.files).toEqual(files)
    jobs.change('job1', { state: 'stopped', endedAt: 1 })
    expect((await api.post('/api/runs', { kind: 'review', fileId: files[0]!.id })).status).toBe(200)
  })

  // With an id it could be opened, and without a word the page would take
  // another file of the same name.
  it('are left out when they are gone or no longer in the folder', async () => {
    writeFileSync(join(folder, 'a.po'), 'x')
    const elsewhere = realpathSync.native(mkdtempSync(join(tmpdir(), 'polyglots-other-')))
    writeFileSync(join(elsewhere, 'b.po'), 'x')
    jobs.put({ id: 'a' }, [], [join(folder, 'a.po'), join(folder, 'gone.po'), join(elsewhere, 'b.po')])
    expect((await api.get('/api/runs/a')).value.job.files.map((f: FileInfo) => f.name)).toEqual(['a.po'])
    saveConfig({ fetchDir: elsewhere })
    writeFileSync(join(elsewhere, 'a.po'), 'x')
    expect((await api.get('/api/runs/a')).value.job.files.map((f: FileInfo) => f.name)).toEqual(['b.po'])
    rmSync(elsewhere, { recursive: true, force: true })
  })

  it('never keep the list of runs from the page', async () => {
    jobs.put({ id: 'a' }, [], [join(folder, 'a.po')])
    vi.spyOn(services.files, 'issue').mockImplementation(() => {
      throw new Error('EACCES: permission denied')
    })
    expect(await api.get('/api/runs')).toMatchObject({ status: 200, value: [{ id: 'a', files: [] }] })
  })
})

describe('POST /api/runs, when it cannot start', () => {
  it('answers 409 while a job that has not ended has the file, and starts another file', async () => {
    const [a, b] = [await idOf('a.po'), await idOf('b.po')]
    const start = (fileId: string) => api.post('/api/runs', { kind: 'review', fileId })
    expect((await start(a)).status).toBe(200)
    for (const state of ['running', 'paused', 'stopping'] as const) {
      jobs.change('job1', { state })
      const { status, value } = await start(a)
      expect([state, status, value.message]).toEqual([state, 409, expect.stringContaining('a.po')])
    }
    expect((await start(b)).status).toBe(200)
    jobs.change('job1', { state: 'done', endedAt: 1 })
    expect((await start(a)).status).toBe(200)
    expect(jobs.started).toHaveLength(3)
  })

  // Each would write over what the other reads or writes.
  it('answers 409 for a file that a run writes, and for a run that would write one', async () => {
    const [a, result, rules] = [await idOf('a.po'), await idOf('a-repaired.po'), await idOf('a-problems.po')]
    const start = async (fileId: string) => {
      const { status, value } = await api.post('/api/runs', { kind: 'review', fileId })
      return [status, value.message]
    }
    expect((await start(a))[0]).toBe(200)
    expect(await start(result)).toEqual([409, expect.stringContaining('a-repaired.po')])
    expect((await start(rules))[0]).toBe(409)
    jobs.change('job1', { state: 'done', endedAt: 1 })
    expect((await start(result))[0]).toBe(200)
    expect(await start(a)).toEqual([409, expect.stringContaining('a-repaired.po')])
    expect(jobs.started).toHaveLength(2)
  })

  it.each(['a[1].po', 'a{b}.po', 'a*.po', 'a?.po'])('refuses the file %s, whose name is a pattern to the command line (N-33)', async (name) => {
    const fileId = await idOf(name)
    const { status, value } = await api.post('/api/runs', { kind: 'review', fileId })
    expect([status, value.message]).toEqual([400, expect.stringContaining('Rename')])
    expect(jobs.started).toEqual([])
  })

  it('answers 503 in fixed words once the server is stopping, and reports no error (N-34)', async () => {
    const fileId = await idOf('a.po')
    jobs.closing()
    const { status, value } = await api.post('/api/runs', { kind: 'review', fileId })
    expect([status, value]).toEqual([503, { message: 'polyglots is stopping, so no run can start. Open it again first.' }])
    expect(errors).toEqual([])
  })

  it('reports any other failure to start', async () => {
    const fileId = await idOf('a.po')
    vi.spyOn(jobs, 'start').mockImplementation(() => {
      throw new Error('disk full')
    })
    expect((await api.post('/api/runs', { kind: 'review', fileId })).status).toBe(500)
    expect(errors.map((e) => e.message)).toEqual(['disk full'])
  })
})

describe('GET /api/runs', () => {
  it('has the jobs and the runs of other processes, the newest first, and no run twice', async () => {
    // Of now: one from before the computer was started does not go any more.
    const from = Date.now() - 10_000
    const at = (n: number): number => from + n
    const db = openJobsDb()
    const run = (file: string, startedAt: number) =>
      startRun(db, { file, command: 'review', locale: 'tr', nplurals: 2, batchSize: 25, engine: 'claude' }, () => startedAt)
    const other = run('/somewhere/other.po', at(3000))
    const own = run('/somewhere/own.po', at(2000))
    endRun(db, run('/somewhere/ended.po', at(5000)), 'stopped')
    db.close()
    jobs.put({ id: 'new', startedAt: at(4000), runIds: [own], title: 'own.po' })
    // jobs.db can be deleted and count from 1 again.
    jobs.put({ id: 'old', startedAt: at(1000), endedAt: at(1500), state: 'done', runIds: [other], pid: process.pid })
    const { value } = await api.get('/api/runs')
    expect(value).toEqual([
      expect.objectContaining({ id: 'new' }),
      { elsewhere: true, runId: other, kind: 'review', title: 'other.po', startedAt: at(3000) },
      expect.objectContaining({ id: 'old' }),
    ])
  })

  // The number of its row is known only after the events were read.
  it('knows a run of its own by the process too', async () => {
    const db = openJobsDb()
    startRun(db, { file: '/a.po', command: 'review', locale: 'tr', nplurals: 2, batchSize: 25, engine: 'claude' })
    db.close()
    jobs.put({ id: 'a', pid: process.pid })
    expect((await api.get('/api/runs')).value).toHaveLength(1)
  })

  it('has the jobs when there is no jobs.db', async () => {
    jobs.put({ id: 'a' })
    expect((await api.get('/api/runs')).value).toEqual([expect.objectContaining({ id: 'a' })])
  })
})

describe('GET /api/runs/:id', () => {
  it('has the job and its events, a page at a time', async () => {
    jobs.put({ id: 'a' }, Array.from({ length: 1001 }, (_, i) => ({ type: 'e', i })))
    const got: number[] = []
    let after = ''
    for (let more = true; more; ) {
      const { value } = await api.get(`/api/runs/a${after}`)
      expect(value.job).toMatchObject({ id: 'a', state: 'running' })
      got.push(...value.events.map((e: { seq: number }) => e.seq))
      after = `?after=${got.at(-1)}`
      more = value.more
    }
    expect(got).toEqual(Array.from({ length: 1001 }, (_, i) => i))
    expect(jobs.limits).toEqual([500, 500, 500])
  })

  // The files of the job are still told apart by their paths, so only the words
  // of what went wrong are cut.
  it('says what went wrong without a path or a key, on every page of events', async () => {
    const file = join(folder, 'of jane', 'a.po')
    const said = `${file}: refused sk-proj-Ab12Cd34Ef56Gh78Ij90`
    jobs.put({ id: 'a' }, [{ type: 'error', message: said }, { type: 'done', summary: reviewSummaryOf(file, { failed: said }) }], [file])
    const { value } = await api.get('/api/runs/a')
    expect(value.events[0].event.message).toBe('a.po: refused [redacted]')
    expect(value.events[1].event.summary).toMatchObject({ file, failed: 'a.po: refused [redacted]' })
  })

  it('answers 404 for a job there is none of, on every route, and 400 for a number that is none', async () => {
    for (const path of ['', '/files', '/reply']) expect((await api.get(`/api/runs/nope${path}`)).status).toBe(404)
    expect((await api.post('/api/runs/nope/control', { word: 'stop' })).status).toBe(404)
    jobs.put({ id: 'a' })
    for (const after of ['x', '-1', '1.5', '']) expect((await api.get(`/api/runs/a?after=${after}`)).status).toBe(400)
  })
})

describe('POST /api/runs/:id/control', () => {
  it('passes on the four words and no other', async () => {
    jobs.put({ id: 'a' })
    for (const word of ['pause', 'resume']) expect((await api.post('/api/runs/a/control', { word })).status).toBe(200)
    expect((await api.post('/api/runs/a/control', { word: 'stop' })).value).toMatchObject({ id: 'a', state: 'stopping' })
    expect((await api.post('/api/runs/a/control', { word: 'end' })).status).toBe(200)
    for (const body of [undefined, {}, { word: 'kill' }, { word: ['stop'] }, 'stop']) expect((await api.post('/api/runs/a/control', body)).status).toBe(400)
    expect(jobs.controlled).toEqual([['a', 'pause'], ['a', 'resume'], ['a', 'stop'], ['a', 'end']])
  })
})

describe('GET /api/runs/:id/files', () => {
  it('has the file with the results of a review, which then downloads', async () => {
    const problemsFile = join(folder, 'a-repaired.po')
    writeFileSync(problemsFile, 'result')
    jobs.put({ id: 'a' }, [{ type: 'done', summary: reviewSummaryOf(join(folder, 'a.po'), { problemsFile }) }])
    const { value } = await api.get('/api/runs/a/files')
    expect(value).toEqual([expect.objectContaining({ name: 'a-repaired.po', size: 6 })])
    expect((await send(api.port, `/api/files/${value[0].id}`, { headers: api.headers })).body).toBe('result')
  })

  it('has the catalogue a translate filled, and each one of several', async () => {
    const files = ['a.po', 'b.po'].map((name) => join(folder, name))
    for (const file of files) writeFileSync(file, 'x')
    jobs.put({ id: 't', kind: 'translate' }, files.map((file) => ({ type: 'done', summary: summaryOf(file) })))
    expect((await api.get('/api/runs/t/files')).value.map((f: FileInfo) => f.name)).toEqual(['a.po', 'b.po'])
  })

  it('has none for a run that wrote none, one that was deleted, and one outside the folder', async () => {
    const outside = join(process.env.POLYGLOTS_HOME!, 'x.po')
    writeFileSync(outside, 'x')
    const done = (patch: Partial<ReviewSummary>) => ({ type: 'done', summary: reviewSummaryOf('a.po', patch) })
    const { problemsFile: _, ...clean } = reviewSummaryOf('a.po')
    jobs.put({ id: 'a' }, [{ type: 'done', summary: clean }, done({ problemsFile: join(folder, 'gone.po') }), done({ problemsFile: outside })])
    expect((await api.get('/api/runs/a/files')).value).toEqual([])
  })
})

// N-36: an empty list says that the run wrote nothing.
it('has no files only for those that are missing or outside, and passes any other error on (N-36)', async () => {
  jobs.put({ id: 'a' }, [{ type: 'done', summary: reviewSummaryOf('a.po', { problemsFile: join(folder, 'x.po') }) }])
  const issue = vi.spyOn(services.files, 'issue')
  const failing = (err: Error) => issue.mockImplementationOnce(() => {
    throw err
  })
  failing(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
  expect((await api.get('/api/runs/a/files')).value).toEqual([])
  failing(new ApiError(403, 'outside'))
  expect((await api.get('/api/runs/a/files')).value).toEqual([])
  failing(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }))
  expect((await api.get('/api/runs/a/files')).status).toBe(500)
  expect(errors).toHaveLength(1)
})

describe('GET /api/runs/:id/reply', () => {
  const summary = (patch: Partial<ReviewSummary> = {}) =>
    reviewSummaryOf('wp-themes-astra-tr.po', { locale: 'tr', repaired: 12, needsReview: 1, unreviewed: 1, pending: 0, byGroup: { glossary: 7, other: 2 }, ...patch })
  const done = (id: string, patch: Partial<ReviewSummary> = {}) => jobs.put({ id, state: 'done', endedAt: 2 }, [{ type: 'job' }, { type: 'done', summary: summary(patch) }, { type: 'exit', code: 0 }])

  /** What ReviewProgress.tsx shows for the same summary. */
  const shown = (s: ReviewSummary, name: string, username?: string) => {
    const message = buildReport(s, 'reviewer')
    return {
      message,
      reply: fillTemplate(loadTemplates('tr').find((t) => t.name === name)!.text, {
        ...(username === undefined ? {} : { username }),
        repaired: s.repaired,
        flagged: s.needsReview + s.unreviewed,
        results: message ?? '',
      }),
    }
  }

  beforeEach(() => {
    createTemplate('tr', 'approved')
    createTemplate('tr', 'declined')
    saveTemplate('tr', 'aaa', 'First by name. {results}')
  })

  it('is what the terminal app shows, in approved unless another is asked for', async () => {
    done('a')
    const { value } = await api.get('/api/runs/a/reply')
    expect(value).toEqual({ ...shown(summary(), 'approved'), template: 'approved', templates: ['approved', 'aaa', 'declined'], caution: replyCaution(summary(), 'string') })
    expect(value.message).toContain('https://translate.wordpress.org/projects/wp-themes/astra/tr/default/')
    expect(value.message).toContain('reviewer')
    const asked = await api.get('/api/runs/a/reply?template=declined&requester=%20%40jane')
    expect(asked.value).toMatchObject({ ...shown(summary(), 'declined', 'jane'), template: 'declined' })
    // Fields nobody filled in.
    expect((await api.get('/api/runs/a/reply?template=&requester=')).value).toEqual(value)
  })

  // A fetch of one project is a batch of one, and each of its events names it.
  it('is there for a batch of one file', async () => {
    done('a')
    const item = { input: 'astra', file: join(folder, 'wp-themes-astra-tr.po') }
    jobs.put({ id: 'one', kind: 'fetch', state: 'done', endedAt: 2 }, [
      { type: 'item-start', item }, { type: 'run', id: 1, item }, { type: 'done', summary: summary(), item }, { type: 'item-end', item, outcome: { state: 'done' } }, { type: 'exit', code: 0 },
    ])
    expect((await api.get('/api/runs/one/reply')).value).toEqual((await api.get('/api/runs/a/reply')).value)
  })

  // N-31: the forum takes HTML, so this is its source, for the page to show as text.
  it('gives the HTML of the reply as it is, not escaped (N-31)', async () => {
    done('a')
    const { value } = await api.get(`/api/runs/a/reply?requester=${encodeURIComponent('<b>&')}`)
    expect(value.message).toContain('<a href="https://')
    expect(value.reply).toContain(value.message)
    expect(value.reply).toContain('@<b>&,')
  })

  it('says that the message has no link while there is no user name', async () => {
    done('a')
    expect((await api.get('/api/runs/a/reply')).value).not.toHaveProperty('noLink')
    saveConfig({ wporgUsername: '' })
    const { value } = await api.get('/api/runs/a/reply')
    expect(value.noLink).toBe('user')
    expect(value.message).not.toContain('<a')
  })

  it('leaves out the message and the caution of a clean review, and still has a reply', async () => {
    const clean = { repaired: 0, needsReview: 0, unreviewed: 0, byGroup: {} }
    done('a', clean)
    const { reply } = shown(summary(clean), 'approved')
    expect((await api.get('/api/runs/a/reply')).value).toEqual({ reply, template: 'approved', templates: ['approved', 'aaa', 'declined'] })
  })

  it('has the message alone for a review that stopped early, or a locale with no templates', async () => {
    done('a', { pending: 3 })
    const { message } = shown(summary(), 'approved')
    expect((await api.get('/api/runs/a/reply')).value).toEqual({ message, templates: ['approved', 'aaa', 'declined'] })
    done('b', { locale: 'nl' })
    expect((await api.get('/api/runs/b/reply')).value).toEqual({ message: buildReport(summary({ locale: 'nl' }), 'reviewer'), templates: [], noLink: 'project' })
    saveConfig({ defaultLocale: 'nl' })
    // The settings make templates for the locale they have, and for no other.
    expect((await api.get('/api/runs/b/reply')).value).toMatchObject({ templates: [], canMakeTemplate: true })
  })

  it.each(['nope', '../secret', '/etc/passwd', 'approved.txt'])('answers 404 to the template %s, and reads no file for it', async (name) => {
    mkdirSync(join(process.env.POLYGLOTS_HOME!, 'config', 'templates'), { recursive: true })
    writeFileSync(join(process.env.POLYGLOTS_HOME!, 'config', 'templates', 'secret.txt'), 'secret')
    done('a')
    expect((await api.get(`/api/runs/a/reply?template=${encodeURIComponent(name)}`)).status).toBe(404)
  })

  it('answers 409 while there is no result, for a run with none, for no review, and for several files', async () => {
    const message = async (id: string) => {
      const { status, value } = await api.get(`/api/runs/${id}/reply`)
      expect(status).toBe(409)
      return value.message as string
    }
    jobs.put({ id: 'going' }, [{ type: 'job' }])
    expect(await message('going')).toContain('no result yet')
    jobs.put({ id: 'lost', state: 'lost', endedAt: 2 }, [{ type: 'job' }])
    expect(await message('lost')).toContain('without a result')
    jobs.put({ id: 't', kind: 'translate' }, [{ type: 'done', summary: summaryOf('a.po') }])
    expect(await message('t')).toContain('Only a review')
    const item = { input: 'a.po', file: '/a.po' }
    const second = { input: 'b.po', file: '/b.po' }
    const ended = { state: 'stopped', endedAt: 2 } as const
    jobs.put({ id: 'two', ...ended }, [{ type: 'done', summary: summary(), item }, { type: 'done', summary: summary(), item: second }])
    expect(await message('two')).toContain('several files')
    // Stopped before the second had a result.
    const half = [{ type: 'done', summary: summary(), item }, { type: 'item-end', item, outcome: { state: 'done' } }, { type: 'item-end', item: second, outcome: { state: 'stopped' } }]
    jobs.put({ id: 'half', ...ended }, half)
    expect(await message('half')).toContain('several files')
    // The next file of a batch is named only when it starts.
    jobs.put({ id: 'first' }, half.slice(0, 2))
    expect(await message('first')).toContain('no result yet')
  })
})

describe('the replies of a run over several files', () => {
  const file = (name: string) => `/f/${name}`
  const reviewed = (name: string, patch: Partial<ReviewSummary> = {}) => reviewSummaryOf(file(name), { locale: 'tr', repaired: 4, needsReview: 0, unreviewed: 0, pending: 0, byGroup: { glossary: 4 }, ...patch })
  const item = (input: string, name: string) => ({ input, file: file(name) })
  const code = item('wp-plugins/woo', 'wp-plugins-woo-dev-tr.po')
  const readme = item('wp-plugins/woo/dev-readme', 'wp-plugins-woo-dev-readme-tr.po')
  const theme = item('koji', 'wp-themes-koji-tr.po')
  const half = item('astra', 'wp-themes-astra-tr.po')
  const ends = (of: { file: string }, summary: ReviewSummary) => ({ type: 'item-end', item: of, outcome: { file: of.file, state: 'done', summary } })
  const events = () => [
    ...[code, theme, half, readme].map((of) => ({ type: 'item-start', item: of })),
    // They go side by side, so they do not end in their order.
    ends(readme, reviewed('wp-plugins-woo-dev-readme-tr.po', { repaired: 1, needsReview: 2, byGroup: { style: 1 } })),
    ends(theme, reviewed('wp-themes-koji-tr.po')),
    ends(half, reviewed('wp-themes-astra-tr.po', { pending: 3 })),
    ends(code, reviewed('wp-plugins-woo-dev-tr.po')),
  ]
  beforeEach(() => {
    createTemplate('tr', 'approved')
    createTemplate('tr', 'declined')
    jobs.put({ id: 'f', kind: 'fetch', state: 'done', endedAt: 2 }, events())
  })
  const reply = async (unit: string, more = '') => (await api.get(`/api/runs/f/reply?unit=${encodeURIComponent(unit)}${more}`)).value

  it('are one for each project, with one for a plugin and its readme, and none for a review that stopped', async () => {
    const reads = jobs.limits.length
    const { value } = await api.get('/api/runs/f/replies')
    // Read once, and not again for each project: a long run has thousands of events.
    expect(jobs.limits.length - reads).toBe(1)
    expect(value).toEqual({
      replies: [
        { unit: code.input, inputs: [code.input, readme.input], answer: await reply(code.input) },
        { unit: theme.input, inputs: [theme.input], answer: await reply(theme.input) },
      ],
    })
  })

  it('are what the terminal app writes, each with a template and a requester of its own', async () => {
    const both = await reply(code.input)
    expect(both).toMatchObject({ template: 'approved', templates: ['approved', 'declined'], caution: replyCaution({ needsReview: 2, unreviewed: 0 }, 'string') })
    // One message for both, naming each page.
    expect(both.message).toContain('/projects/wp-plugins/woo/dev/tr/default/')
    expect(both.message).toContain('/projects/wp-plugins/woo/dev-readme/tr/default/')
    expect(both.reply).toContain(both.message)
    const other = await reply(theme.input, '&template=declined&requester=%40jane')
    expect(other.message).toBe(buildReport(reviewed('wp-themes-koji-tr.po'), 'reviewer'))
    expect(other.reply).toBe(fillTemplate(loadTemplates('tr').find((t) => t.name === 'declined')!.text, { username: 'jane', repaired: 4, flagged: 0, results: other.message }))
    expect(other).not.toHaveProperty('caution')
  })

  it('have the message alone without a template', async () => {
    jobs.put({ id: 'f', kind: 'fetch', state: 'done', endedAt: 2 }, [ends(theme, reviewed('wp-themes-koji-tr.po', { locale: 'nl' }))])
    // The name of the file is of another locale, so nothing says the project.
    expect(await reply(theme.input)).toEqual({ templates: [], message: expect.any(String), noLink: 'project' })
    // The settings make templates for the locale they have, and for no other.
    saveConfig({ defaultLocale: 'nl' })
    const answer = { templates: [], canMakeTemplate: true, message: expect.any(String), noLink: 'project' }
    expect(await reply(theme.input)).toEqual(answer)
    expect((await api.get('/api/runs/f/replies')).value.replies).toEqual([{ unit: theme.input, inputs: [theme.input], answer }])
  })

  it('are not there for a unit there is none of, nor while the run goes on', async () => {
    for (const path of ['reply?unit=astra', 'reply?unit=nope', `reply?unit=${encodeURIComponent(theme.input)}&template=nope`]) expect((await api.get(`/api/runs/f/${path}`)).status).toBe(404)
    // Its readme may still follow, and be one with it.
    jobs.put({ id: 'going', kind: 'fetch' }, events())
    for (const path of ['replies', 'reply?unit=koji']) expect((await api.get(`/api/runs/going/${path}`)).status).toBe(409)
    expect((await api.get('/api/runs/nope/replies')).status).toBe(404)
  })

  it('are none after a translate, or a run that ended with nothing', async () => {
    jobs.put({ id: 't', kind: 'fetch', state: 'done', endedAt: 2 }, [{ type: 'item-end', item: theme, outcome: { state: 'done', summary: summaryOf(theme.file) } }])
    jobs.put({ id: 'n', kind: 'fetch', state: 'failed', endedAt: 2 }, [{ type: 'item-end', item: theme, outcome: { state: 'failed', reason: 'bad' } }, { type: 'item-end', item: null, outcome: null }])
    for (const id of ['t', 'n']) expect((await api.get(`/api/runs/${id}/replies`)).value).toEqual({ replies: [] })
  })
})
