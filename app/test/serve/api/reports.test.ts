import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveConfig } from '../../../src/config.js'
import { openJobsDb } from '../../../src/jobs/db.js'
import { endRun, recordBatchFailure, startRun } from '../../../src/jobs/runs.js'
import { logsDir, runLogStem } from '../../../src/logs/paths.js'
import { secretsFile } from '../../../src/paths.js'
import { answerFor, claimReport } from '../../../src/report/answers.js'
import { CONTACT_MAX, type Report } from '../../../src/report/build.js'
import { sendReport, type SendResult } from '../../../src/report/send.js'
import { MAX_CONTACT_LENGTH, type ReportPreview, type ReportStatus } from '../../../src/serve/api-types.js'
import { routes } from '../../../src/serve/api/index.js'
import type { Services } from '../../../src/serve/services.js'
import { own, send as request } from '../helpers.js'
import { fakeJobs, fakeServices, startApi, type Api, type FakeJobs } from '../services.js'

// The problem report of the page. It is the one thing that the page can have
// sent off this computer, so most of these are about what must not happen.

const PID = 4242
let jobs: FakeJobs
let services: Services
let api: Api
let errors: Error[]
let sent: Report[]
let answer: () => Promise<SendResult>
let shown: Array<string | undefined>

beforeEach(async () => {
  saveConfig({ defaultLocale: 'tr', wporgUsername: 'reviewer' })
  jobs = fakeJobs()
  errors = []
  sent = []
  shown = []
  answer = async () => ({ ok: true, id: 'r1' })
  services = fakeServices({
    jobs,
    sendReport: async (body) => {
      sent.push(JSON.parse(gunzipSync(body).toString('utf8')) as Report)
      return answer()
    },
    onError: (err) => void errors.push(err),
    showInFolder: async (_, file) => (shown.push(file), true),
  })
  api = await startApi(services, (err) => errors.push(err))
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await api.server.close()
  expect(errors).toEqual([])
})

function inDb<T>(work: (db: ReturnType<typeof openJobsDb>) => T): T {
  const db = openJobsDb()
  try {
    return work(db)
  } finally {
    db.close()
  }
}

/** A run of the job with a batch that was given up, and its log. */
function failedRun({ engine = 'claude:sonnet', pid = PID, text = 'timed out', debug = {} as Record<string, string>, command = 'review' as 'review' | 'translate' } = {}): number {
  return inDb((db) => {
    const id = startRun(db, { file: '/f/a.po', command, locale: 'tr', nplurals: 2, batchSize: 40, engine }, () => 5000)
    db.prepare('UPDATE run SET pid = ? WHERE id = ?').run(pid, id)
    recordBatchFailure(db, { runId: id, batch: 1, attempt: 2, size: 40, phase: 'review', reason: text, ms: 1, final: true, at: 6000 })
    endRun(db, id, 'failed')
    const stem = runLogStem(5000, id)
    mkdirSync(join(logsDir(), stem), { recursive: true })
    writeFileSync(join(logsDir(), `${stem}.jsonl`), `${JSON.stringify({ t: 5000, kind: 'note', text })}\n`)
    for (const [name, content] of Object.entries(debug)) writeFileSync(join(logsDir(), stem, name), content)
    return id
  })
}
/** A job that has ended with such a run. */
function failedJob(opts: Parameters<typeof failedRun>[0] = {}): number {
  const run = failedRun(opts)
  jobs.put({ id: 'a', state: 'failed', endedAt: 9000, pid: PID, runIds: [run] })
  return run
}
const status = async (id = 'a') => (await api.get(`/api/runs/${id}/report`)).value as ReportStatus
const preview = async (body: unknown = {}) => {
  const { status: code, value } = await api.post('/api/runs/a/report/preview', body)
  expect(code, JSON.stringify(value)).toBe(200)
  return value as ReportPreview
}
const part = async (id: string, index: number | string) => api.get(`/api/runs/a/report/preview/${id}/${index}`)
const press = (id: unknown) => api.post('/api/runs/a/report/send', { preview: id })

describe('whether there is something to report', () => {
  it('is said of a run that has ended with a problem, with the name to offer for the contact line', async () => {
    failedJob()
    expect(await status()).toEqual({ state: 'open', name: 'reviewer', files: 1, isDebug: true })
    saveConfig({ wporgUsername: '' })
    for (const name of readdirSync(logsDir())) if (!name.includes('.')) rmSync(join(logsDir(), name), { recursive: true })
    expect(await status()).toEqual({ state: 'open', files: 1 })
  })

  it('is not while it goes on, after a run without one, nor for one that wrote no record', async () => {
    const run = failedRun()
    jobs.put({ id: 'a', state: 'running', pid: PID, runIds: [run] })
    expect(await status()).toEqual({ state: 'none' })
    const fine = inDb((db) => {
      const id = startRun(db, { file: '/f/a.po', command: 'review', locale: 'tr', nplurals: 2, batchSize: 40, engine: 'claude' })
      db.prepare("UPDATE run SET pid = ?, state = 'done' WHERE id = ?").run(PID, id)
      return id
    })
    jobs.put({ id: 'b', state: 'done', endedAt: 9000, pid: PID, runIds: [fine] })
    jobs.put({ id: 'c', state: 'failed', endedAt: 9000, pid: PID, runIds: [] })
    expect(await status('b')).toEqual({ state: 'none' })
    expect(await status('c')).toEqual({ state: 'none' })
  })

  it('is not when the person never wants to be asked, and nothing can be sent then', async () => {
    failedJob()
    const { id } = await preview()
    saveConfig({ problemReports: 'never' })
    expect(await status()).toEqual({ state: 'none' })
    expect((await press(id)).value).toEqual({ state: 'none' })
    expect((await api.post('/api/runs/a/report/preview', {})).status).toBe(409)
    expect(sent).toEqual([])
  })

  // jobs.db can be deleted, and counts from 1 again: the number is then that
  // of another run, of which the person of this window has not seen anything.
  it('is not of a run of another process that has the number now', async () => {
    failedJob({ pid: 77 })
    expect(await status()).toEqual({ state: 'none' })
    expect((await api.post('/api/runs/a/report/preview', {})).status).toBe(409)
  })
})

describe('what is shown', () => {
  it('is what is sent, to the letter', async () => {
    failedJob({ text: '<img src=x onerror=alert(1)> said the agent', debug: { 'batch-001.txt': 'the prompt' } })
    const { id, parts, bytes, limit } = await preview({ contact: 'slack: me' })
    expect(bytes).toBeGreaterThan(100)
    expect(limit).toBe(1_000_000)
    // The logs change after it was looked at, as when another run writes to the
    // lookups of the day.
    for (const name of readdirSync(logsDir())) rmSync(join(logsDir(), name), { recursive: true })
    const texts = await Promise.all(parts.map((_, i) => part(id, i).then(({ value }) => value as { name: string; text: string })))
    expect(texts.map(({ name }) => name)).toEqual(parts.map(({ name }) => name))
    expect((await press(id)).value).toEqual({ state: 'sent', id: 'r1', cut: [] })
    const [report] = sent
    const [run] = report!.runs
    const { runs: _, contact, ...rest } = report!
    expect(texts.map(({ text }) => text)).toEqual([
      JSON.stringify(rest, null, 2), run!.log, JSON.stringify({ row: run!.row, failures: run!.failures }, null, 2), run!.mcp, 'the prompt', 'slack: me',
    ])
    expect(contact).toBe('slack: me')
    expect(run!.log).toContain('<img src=x onerror=alert(1)>')
  })

  it('has another contact line without being built anew', async () => {
    failedJob()
    const first = await preview({ contact: 'me' })
    for (const name of readdirSync(logsDir())) rmSync(join(logsDir(), name), { recursive: true })
    const second = await preview({ contact: 'you', from: first.id })
    expect(second.id).not.toBe(first.id)
    expect(second.parts.map(({ name }) => name)).toEqual(first.parts.map(({ name }) => name))
    expect(second.parts[1]!.bytes).toBeGreaterThan(0)
    expect((await part(second.id, second.parts.length - 1)).value).toEqual({ name: 'contact line', text: 'you' })
    const none = await preview({ from: second.id })
    expect(none.parts.map(({ name }) => name)).not.toContain('contact line')
  })

  // It would have what was logged since, which the person has not read.
  it('is not made anew in the place of one that was read and is gone', async () => {
    const run = failedJob()
    const { id } = await preview()
    for (let i = 0; i < 10; i++) await preview()
    appendFileSync(join(logsDir(), `${runLogStem(5000, run)}.jsonl`), '{"t":5001,"kind":"later"}\n')
    expect((await press(id)).status).toBe(410)
    for (const from of [id, 'nope', null, 7]) expect((await api.post('/api/runs/a/report/preview', { contact: 'me', from })).status).toBe(410)
    expect(sent).toEqual([])
    expect(await status()).toMatchObject({ state: 'open' })
    // Asked for one without it, the server makes another, to be read.
    const next = await preview({ contact: 'me' })
    expect((await part(next.id, 1)).value.text).toContain('later')
  })

  it('is made one at a time, and each is right', async () => {
    failedJob()
    let going = 0
    let most = 0
    services.discoverAgents = async () => {
      most = Math.max(most, (going += 1))
      await new Promise((resolve) => setTimeout(resolve, 5))
      going -= 1
      return []
    }
    const made = await Promise.all(['a', 'b', 'c'].map((contact) => preview({ contact })))
    expect(most).toBe(1)
    for (const [i, contact] of ['a', 'b', 'c'].entries()) expect((await part(made[i]!.id, made[i]!.parts.length - 1)).value.text).toBe(contact)
    // One that fails does not hold up the next.
    expect((await api.post('/api/runs/a/report/preview', { contact: 7 })).status).toBe(400)
    await preview()
  })

  it('names the AI and the model that the run had, and not those of the settings', async () => {
    saveConfig({ reviewProvider: 'antigravity' })
    failedJob({ engine: 'claude:sonnet' })
    await press((await preview()).id)
    // The version is that of the agents' stand-in.
    expect(sent[0]!.provider).toMatchObject({ name: 'claude', model: 'sonnet' })
    expect(sent[0]!.batchSize).toBe(40)
  })

  it.each([
    ['rules', 'review', { name: 'rules' }],
    ['local:ollama:qwen3:8b', 'review', { name: 'local', model: 'ollama:qwen3:8b' }],
    ['deepl', 'translate', { name: 'antigravity' }],
  ] as const)('names it for %s', async (engine, command, provider) => {
    saveConfig({ reviewProvider: 'antigravity' })
    failedJob({ engine, command })
    await press((await preview()).id)
    expect(sent[0]!.provider).toMatchObject(provider)
  })

  it('has no key, no token, no code and no name of the home folder in it', async () => {
    const key = 'sk-proj-Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z'
    const code = services.sessions.issueCode()
    mkdirSync(dirname(secretsFile()), { recursive: true })
    writeFileSync(secretsFile(), `OPENAI_API_KEY=${key}\n`)
    const text = `${key} ${api.token} http://127.0.0.1:1/auth?code=${code} ${homedir()}/a.po`
    failedJob({ text, debug: { 'batch-001.txt': text } })
    const { id, parts } = await preview({ contact: text.slice(0, 190) })
    const again = await preview({ contact: api.token, from: id })
    const texts = await Promise.all([...parts.map((_, i) => part(id, i)), ...again.parts.map((_, i) => part(again.id, i))])
    await press(again.id)
    for (const place of [JSON.stringify(texts.map(({ value }) => value)), JSON.stringify(sent)]) {
      for (const secret of [key, api.token, code, homedir()]) expect(place).not.toContain(secret)
      expect(place).toContain('[redacted]')
    }
  })

  it('takes a contact line of one line and of the length that the endpoint takes', async () => {
    expect(MAX_CONTACT_LENGTH).toBe(CONTACT_MAX)
    failedJob()
    const { id, parts } = await preview({ contact: 'a\r\nb\u0000c' })
    expect((await part(id, parts.length - 1)).value.text).toBe('a  b c')
    for (const contact of ['x'.repeat(CONTACT_MAX + 1), 7, ['x'], { a: 1 }, null]) {
      expect((await api.post('/api/runs/a/report/preview', { contact })).status, JSON.stringify(contact)).toBe(400)
    }
  })

  it('says what was cut to fit, and that one which cannot be made to fit is not sent', async () => {
    failedJob({ debug: { 'big.txt': 'x'.repeat(9_000_000) } })
    const { cut } = await preview()
    expect(cut).toEqual([expect.stringMatching(/run\d+\/big\.txt$/)])
    failedJob({ text: 'y'.repeat(9_000_000) })
    const { status: code, value } = await api.post('/api/runs/a/report/preview', {})
    expect(code).toBe(413)
    expect(value.message).toMatch(/1 MB/)
  })
})

describe('Send', () => {
  it('sends once, however often and from wherever it is pressed', async () => {
    failedJob()
    const [one, two] = [await preview(), await preview()]
    let finish!: () => void
    answer = () => new Promise((resolve) => (finish = () => resolve({ ok: true, id: 'r1' })))
    const first = press(one.id)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    // Long work of the server's own, so it neither stops nor makes way.
    expect(services.busy.count()).toBe(1)
    for (const id of [one.id, two.id]) expect((await press(id)).value).toEqual({ state: 'sending' })
    expect((await api.post('/api/runs/a/report/decline', {})).value).toEqual({ state: 'sending' })
    expect(await status()).toEqual({ state: 'sending' })
    finish()
    expect((await first).value).toEqual({ state: 'sent', id: 'r1', cut: [] })
    expect(services.busy.count()).toBe(0)
    expect((await press(two.id)).value).toMatchObject({ state: 'sent' })
    expect((await api.post('/api/runs/a/report/preview', {})).status).toBe(409)
    expect(sent).toHaveLength(1)
  })

  it('is over for a server that is started after it', async () => {
    failedJob()
    const { id } = await preview()
    await press(id)
    const next = await startApi(fakeServices({ jobs, sendReport: async () => { throw new Error('sent again') } }))
    try {
      expect((await next.get('/api/runs/a/report')).value).toEqual({ state: 'sent', id: 'r1', cut: [] })
      expect((await next.post('/api/runs/a/report/send', { preview: id })).value).toMatchObject({ state: 'sent' })
    } finally {
      await next.server.close()
    }
  })

  it('goes on when the page does not wait for the answer', async () => {
    failedJob()
    const { id } = await preview()
    let finish!: () => void
    answer = () => new Promise((resolve) => (finish = () => resolve({ ok: true, id: 'r1' })))
    const left = new AbortController()
    const asked = fetch(`http://127.0.0.1:${api.port}/api/runs/a/report/send`, {
      method: 'POST', signal: left.signal, body: JSON.stringify({ preview: id }), headers: { ...own(api.port), ...api.headers },
    }).catch(() => 'left')
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    left.abort()
    expect(await asked).toBe('left')
    finish()
    await vi.waitFor(async () => expect(await status()).toMatchObject({ state: 'sent' }))
  })

  it('takes only a report that this server has shown for this run', async () => {
    const run = failedJob()
    const { id } = await preview()
    jobs.put({ id: 'b', state: 'failed', endedAt: 9000, pid: PID, runIds: [run] })
    expect((await api.post('/api/runs/b/report/send', { preview: id })).status).toBe(410)
    expect((await api.get(`/api/runs/b/report/preview/${id}/0`)).status).toBe(410)
    for (const wrong of ['nope', undefined, 7, [id], '__proto__']) expect((await press(wrong)).status).toBe(410)
    for (const index of [-1, 99, 'x', '1e0', '__proto__']) expect((await part(id, index)).status).toBe(404)
    expect(sent).toEqual([])
    expect(await status()).toMatchObject({ state: 'open' })
  })

  it('tells every window when it begins and when it has ended', async () => {
    failedJob()
    const { id } = await preview()
    const told: string[] = []
    services.changes.subscribe((what) => told.push(what))
    await press(id)
    expect(told).toEqual(['jobs', 'jobs'])
  })

  it('saves what could not be sent, names no path, and shows the file', async () => {
    failedJob()
    answer = async () => ({ ok: false, message: `could\nnot reach ${'x'.repeat(500)}` })
    const { value } = await press((await preview()).id)
    expect(value).toMatchObject({ state: 'kept', file: expect.stringMatching(/^report-[\w-]+-run\d+\.json\.gz$/) as string })
    expect(value.message).toMatch(/^could not reach x+$/)
    expect(value.message.length).toBeLessThanOrEqual(200)
    const path = join(logsDir(), value.file as string)
    expect(JSON.parse(gunzipSync(readFileSync(path)).toString('utf8'))).toEqual(sent[0])
    expect((await api.post('/api/runs/a/report/reveal', { file: '/etc/passwd' })).value).toEqual({ opened: true })
    expect(shown).toEqual([path])
    // The logs are kept for two weeks, and this one with them.
    rmSync(path)
    expect((await api.post('/api/runs/a/report/reveal', {})).status).toBe(404)
  })

  it('takes a stand-in that throws for a report that was not sent', async () => {
    failedJob()
    answer = async () => { throw new Error('no') }
    expect((await press((await preview()).id)).value).toMatchObject({ state: 'kept' })
    // What went wrong is for the log of the server, which the test looks at.
    expect(errors.splice(0).map(({ message }) => message)).toEqual(['no'])
  })

  it('says when it could not be saved either', async () => {
    failedJob()
    const { id } = await preview()
    rmSync(logsDir(), { recursive: true })
    writeFileSync(logsDir(), 'a file in the place of the folder')
    answer = async () => ({ ok: false, message: 'no' })
    expect((await press(id)).value).toEqual({ state: 'lost', message: 'no', cut: [] })
    expect((await api.post('/api/runs/a/report/reveal', {})).status).toBe(409)
  })
})

describe('Don’t send', () => {
  it('is kept, and nothing can be sent after it', async () => {
    const run = failedJob()
    const { id } = await preview()
    expect((await api.post('/api/runs/a/report/decline', {})).value).toEqual({ state: 'declined' })
    expect(await status()).toEqual({ state: 'declined' })
    expect((await press(id)).value).toEqual({ state: 'declined' })
    expect(sent).toEqual([])
    expect(existsSync(join(logsDir(), `report-${runLogStem(5000, run)}.json.gz`))).toBe(false)
    expect(inDb((db) => answerFor(db, [run]))).toEqual({ state: 'declined' })
  })

  it('of one run of several leaves the question for the others', async () => {
    const [a, b] = [failedRun(), failedRun()]
    inDb((db) => claimReport(db, [a], 'declined'))
    jobs.put({ id: 'a', state: 'failed', endedAt: 9000, pid: PID, runIds: [a, b] })
    expect(await status()).toMatchObject({ state: 'open' })
    await press((await preview()).id)
    expect(sent[0]!.runs.map(({ row }) => (row as { id: number }).id)).toEqual([b])
    expect(await status()).toMatchObject({ state: 'sent' })
  })

  // The report that was looked at has that run in it.
  it('of one run of several keeps the report of them all from going out', async () => {
    const [a, b] = [failedRun(), failedRun()]
    jobs.put({ id: 'a', state: 'failed', endedAt: 9000, pid: PID, runIds: [a, b] })
    const { id } = await preview()
    inDb((db) => claimReport(db, [a], 'declined'))
    expect((await press(id)).status).toBe(410)
    expect(sent).toEqual([])
    await press((await preview()).id)
    expect(sent[0]!.runs).toHaveLength(1)
  })
})

describe('who can do it', () => {
  const all = routes.filter(({ path }) => path.includes('/report'))
  const calls = [
    ['GET', '/api/runs/a/report'], ['POST', '/api/runs/a/report/preview'], ['GET', '/api/runs/a/report/preview/x/0'],
    ['POST', '/api/runs/a/report/send'], ['POST', '/api/runs/a/report/decline'], ['POST', '/api/runs/a/report/reveal'],
  ] as const

  it('only the page, with every route', async () => {
    expect(all).toHaveLength(calls.length)
    expect(all.filter(({ open, local }) => open || local)).toEqual([])
    failedJob()
    const { id } = await preview()
    for (const [method, path] of calls) {
      const body = JSON.stringify({ preview: id })
      const ask = async (headers: Record<string, string>) => (await request(api.port, path, { method, headers, ...(method === 'POST' ? { body } : {}) })).status
      expect(await ask(own(api.port)), `${path} without a token`).toBe(401)
      expect(await ask({ ...own(api.port), 'x-polyglots-session': 'old' }), `${path} with an old token`).toBe(401)
      if (method === 'GET') continue
      // Another site, a form of it, and a page that rebinds its name.
      expect(await ask({ ...own(api.port), ...api.headers, origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' })).toBe(403)
      expect(await ask({ ...own(api.port), ...api.headers, 'content-type': 'text/plain' })).toBe(415)
      expect(await ask({ ...own(api.port), ...api.headers, host: 'evil.test' })).toBe(421)
      expect((await request(api.port, path, { headers: api.headers })).status, `GET ${path}`).toBe(405)
    }
    expect(sent).toEqual([])
    expect(await status()).toMatchObject({ state: 'open' })
  })

  it('and nobody for a run that is not there', async () => {
    for (const [method, path] of calls) {
      const res = method === 'GET' ? await api.get(path) : await api.post(path, { preview: 'x' })
      expect(res.status, path).toBe(404)
    }
  })
})

// Once with the real sending, to a server of this test's own.
describe('the address', () => {
  let endpoint: Server
  let got: Array<{ url: string | undefined; encoding: string | undefined; report: Report }>
  beforeEach(async () => {
    got = []
    endpoint = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        got.push({ url: req.url, encoding: req.headers['content-encoding'], report: JSON.parse(gunzipSync(Buffer.concat(chunks)).toString('utf8')) as Report })
        res.setHeader('content-type', 'application/json').end(JSON.stringify({ id: 'e1' }))
      })
    })
    await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve))
  })
  afterEach(() => new Promise((resolve) => endpoint.close(resolve)))

  it('is the one of the server, whatever the page sends beside the report', async () => {
    vi.stubEnv('POLYGLOTS_REPORTS_URL', `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}/reports`)
    services.sendReport = (body) => sendReport(fetch, body)
    failedJob()
    const { id } = await preview({ contact: 'me', url: 'http://127.0.0.1:9/evil', runIds: [99], home: '/' })
    const { value } = await api.post('/api/runs/a/report/send', { preview: id, url: 'http://127.0.0.1:9/evil', contact: 'evil' })
    expect(value).toEqual({ state: 'sent', id: 'e1', cut: [] })
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ url: '/reports', encoding: 'gzip', report: { contact: 'me' } })
  })
})
