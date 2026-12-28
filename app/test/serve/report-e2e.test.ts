import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Report } from '../../src/report/build.js'
import { reportsUrl } from '../../src/report/send.js'
import type { ReportPreview, ReportStatus } from '../../src/serve/api-types.js'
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
    expect(await page.get<ReportStatus>(report)).toEqual({ state: 'open', contact: 'reviewer' })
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
})
