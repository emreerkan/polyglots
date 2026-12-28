import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveConfig } from '../../src/config.js'
import type { Report } from '../../src/report/build.js'
import { reportsUrl } from '../../src/report/send.js'
import type { ProjectsAnswer, ReportPreview, ReportStatus, RunRequest } from '../../src/serve/api-types.js'
import { exportUrl, localePageUrl } from '../../src/wporg/projects.js'
import { samplePo } from '../integration/helpers.js'
import { useFakeNetwork } from './fake-network.js'
import { own, send } from './helpers.js'
import { EXPORT, follow, isGone, openPage, posix, session, startServer, TIMEOUT_MS, useFullServer } from './full-server.js'

// A problem report from a real run to a real request: the review is a process
// of its own that asks an agent, the record and the logs are what it writes,
// and the report goes out by the sending that polyglots has, to a server of
// this test. What is taken for granted elsewhere is only seen here: that the
// record of a run has the process that the job knows, and what an agent that
// fails leaves in the logs.

let endpoint: HttpServer
let got: Report[]

useFullServer()
beforeEach(async () => {
  got = []
  endpoint = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      got.push(JSON.parse(gunzipSync(Buffer.concat(chunks)).toString('utf8')) as Report)
      res.setHeader('content-type', 'application/json').end(JSON.stringify({ id: 'e1' }))
    })
  })
  await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve))
  vi.stubEnv('POLYGLOTS_REPORTS_URL', `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}/`)
})
afterEach(() => new Promise((resolve) => endpoint.close(resolve)))

describe.skipIf(!posix)('a problem report', () => {
  it('goes from a review whose agent fails to the endpoint, once', async () => {
    expect(new URL(reportsUrl()).hostname).toBe('127.0.0.1')
    vi.stubEnv('FAKE_CLAUDE_MODE', 'exit1')
    const page = await openPage(await startServer())
    const post = async <T>(path: string, body: unknown): Promise<T> => {
      const res = await send(page.port, path, { method: 'POST', headers: { ...own(page.port), ...session(page.token) }, body: JSON.stringify(body) })
      expect(res.status, res.body).toBe(200)
      return JSON.parse(res.body) as T
    }
    const file = await page.upload()
    const job = await page.start({ kind: 'review', fileId: file.id })
    const stream = follow(page, job.id)
    await stream.until('exit')
    stream.close()
    await isGone(job.pid)

    const report = `/api/runs/${job.id}/report`
    expect(await page.get<ReportStatus>(report)).toEqual({ state: 'open', name: 'reviewer', files: 1 })
    const { id } = await post<ReportPreview>(`${report}/preview`, { contact: 'me' })
    expect(got).toEqual([])
    const [first, second] = await Promise.all([post<ReportStatus>(`${report}/send`, { preview: id }), post<ReportStatus>(`${report}/send`, { preview: id })])
    expect([first.state, second.state].sort()).toEqual(['sending', 'sent'])
    expect(await page.get<ReportStatus>(report)).toEqual({ state: 'sent', id: 'e1', cut: [] })
    expect(got).toHaveLength(1)
    const [sent] = got
    expect(sent).toMatchObject({ contact: 'me', provider: { name: 'claude' }, batchSize: 100 })
    expect((sent!.runs[0]!.row as { file: string }).file).toMatch(new RegExp(`^~/.*${EXPORT.replace('.', '\\.')}$`))
    expect(sent!.runs[0]!.failures.length).toBeGreaterThan(0)
    expect(sent!.runs[0]!.log).toContain('batch')
    expect(JSON.stringify(sent)).not.toContain(page.token)
  }, TIMEOUT_MS)

  // What src/report/words.ts says before anybody agrees to it, for each kind of
  // run. Nothing of a catalogue but what the agent has printed, unless it was in
  // debug mode.
  it.each([['review', false], ['review', true], ['translate', false], ['translate', true], ['fetch', false], ['fetch', true]] as const)('of a %s has what the question says, with debug mode %s', async (kind, debug) => {
    expect(new URL(reportsUrl()).hostname).toBe('127.0.0.1')
    vi.stubEnv('FAKE_CLAUDE_MODE', 'exit1')
    saveConfig({ defaultLocale: 'tr', defaultDraftEngine: 'local', debug })
    useFakeNetwork({
      [localePageUrl('wp-themes', 'koji', 'tr')]: { body: readFileSync(join(import.meta.dirname, '../fixtures/wporg/theme-page.html'), 'utf8') },
      [exportUrl('wp-themes', 'koji', undefined, 'tr', 'waiting')]: { body: readFileSync(samplePo, 'utf8') },
    })
    const page = await openPage(await startServer())
    const post = async <T>(path: string, body: unknown): Promise<T> => {
      const res = await send(page.port, path, { method: 'POST', headers: { ...own(page.port), ...session(page.token) }, body: JSON.stringify(body) })
      expect(res.status, res.body).toBe(200)
      return JSON.parse(res.body) as T
    }
    const request = async (): Promise<RunRequest> => {
      if (kind === 'fetch') return { kind, get: 'waiting', projectIds: (await post<ProjectsAnswer>('/api/projects', { text: 'wp-themes/koji' })).projects.map(({ id }) => id) }
      const { id: fileId } = await page.upload()
      return kind === 'review' ? { kind, fileId } : { kind, fileId, mode: 'pending' }
    }
    const job = await page.start(await request())
    const stream = follow(page, job.id)
    await stream.until('exit')
    stream.close()
    await isGone(job.pid)

    const report = `/api/runs/${job.id}/report`
    expect(await page.get<ReportStatus>(report)).toEqual({ state: 'open', name: 'reviewer', files: 1, ...(debug ? { isDebug: true } : {}) })
    await post(`${report}/send`, { preview: (await post<ReportPreview>(`${report}/preview`, {})).id })
    const [run, ...others] = got[0]!.runs
    expect(others).toEqual([])
    // The log, the name and the place of the file, and what the agent answered.
    expect(run!.log).toContain('"run-start"')
    expect((run!.row as { file: string }).file).toMatch(/^~\/.*\.po$/)
    expect(JSON.stringify(run!.failures)).toContain('claude exited with exit code 1')
    expect(got[0]).not.toHaveProperty('contact')
    const files = run!.debug.map(({ name }) => name.replace(/^batch-\d+-attempt-\d+\./, ''))
    if (debug) {
      expect(files).toEqual(expect.arrayContaining(['prompt.txt', 'stdout.txt', 'stderr.txt', 'entries.jsonl']))
      expect(run!.debug.find(({ name }) => name.endsWith('prompt.txt'))!.text).toContain(kind === 'translate' ? 'Save Changes' : 'Powered by Sample Forms')
    } else {
      expect(files).toEqual([])
      expect(JSON.stringify(got[0])).not.toMatch(/Save Changes|Powered by Sample Forms/)
    }
  }, TIMEOUT_MS)
})
