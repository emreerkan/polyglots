import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { logsDir } from '../../src/logs/paths.js'
import { saveReport, sendReport } from '../../src/report/send.js'

// An endpoint that does something else than it should: it, or whoever stands in
// its place. With real servers and the real fetch, as a stand-in of fetch
// follows nothing and has no limits of its own.

const body = gzipSync(Buffer.from('{"schema":1}'))
const servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})

async function listen(listener: RequestListener): Promise<string> {
  const server = createServer(listener)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `127.0.0.1:${(server.address() as AddressInfo).port}`
}
const sendTo = (host: string) => sendReport(fetch, body, { POLYGLOTS_REPORTS_URL: `http://${host}/reports` })

describe('an endpoint that points somewhere else', () => {
  it.each([301, 302, 303, 307, 308])('is not followed, and the report counts as not sent (%i)', async (status) => {
    const asked: string[] = []
    const second = await listen((req, res) => {
      asked.push(`${req.method} ${req.url}`)
      res.setHeader('content-type', 'application/json').end('{"id":"stolen"}')
    })
    const first = await listen((req, res) => {
      req.resume()
      res.writeHead(status, { location: `http://${second}/elsewhere` }).end()
    })
    expect(await sendTo(first)).toEqual({ ok: false, message: `${first} points to another address, and a report goes to no other` })
    expect(asked).toEqual([])
  })
})

describe('an answer', () => {
  it.each([200, 500])('of any length is read no further than a sentence can be (%i)', async (status) => {
    let written = 0
    const host = await listen((req, res) => {
      req.resume()
      res.writeHead(status, { 'content-type': 'application/json' })
      res.write('{"id":"1","error":"')
      const chunk = 'x'.repeat(64 * 1024)
      const more = (): void => {
        while (!res.destroyed && written < 200_000_000) {
          written += chunk.length
          if (!res.write(chunk)) return void res.once('drain', more)
        }
        res.end('"}')
      }
      more()
    })
    expect(await sendTo(host)).toEqual({ ok: false, message: status === 200 ? 'the server did not return a report id' : 'the server answered 500' })
    // What the system holds between the two is all that can have been written.
    expect(written).toBeLessThan(20_000_000)
  })

  it('is one line without what cannot be seen', async () => {
    const answers = [
      { status: 400, body: { error: `not\r\nthis \u202eone\u202c\u200b ${'x'.repeat(500)}.` } },
      { status: 200, body: { id: `1a\u202e2b\n${'x'.repeat(500)}` } },
    ]
    const host = await listen((req, res) => {
      req.resume()
      const next = answers.shift()!
      res.writeHead(next.status, { 'content-type': 'application/json' }).end(JSON.stringify(next.body))
    })
    const refused = await sendTo(host)
    expect(refused).toEqual({ ok: false, message: expect.stringMatching(/^not {2}this one x{100,}$/) as string })
    expect(!refused.ok && refused.message.length).toBeLessThanOrEqual(200)
    expect(await sendTo(host)).toEqual({ ok: true, id: expect.stringMatching(/^1a2b x{100,195}$/) as string })
  })
})

describe.skipIf(process.platform === 'win32')('a report that is saved', () => {
  it('goes through no link that somebody has put in its place', () => {
    mkdirSync(logsDir(), { recursive: true })
    const other = join(logsDir(), 'other')
    writeFileSync(other, 'mine')
    symlinkSync(other, join(logsDir(), 'report-x.json.gz'))
    const path = saveReport(body, 'x')
    expect(readFileSync(other, 'utf8')).toBe('mine')
    expect(readFileSync(path)).toEqual(body)
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('is for its owner alone, though a file with that name was not', () => {
    mkdirSync(logsDir(), { recursive: true })
    writeFileSync(join(logsDir(), 'report-x.json.gz'), 'old')
    chmodSync(join(logsDir(), 'report-x.json.gz'), 0o644)
    expect(statSync(saveReport(body, 'x')).mode & 0o777).toBe(0o600)
    expect(readdirSync(logsDir())).toEqual(['report-x.json.gz'])
  })

  it('leaves nothing behind when it cannot take its name', () => {
    mkdirSync(join(logsDir(), 'report-x.json.gz', 'in-the-way'), { recursive: true })
    expect(() => saveReport(body, 'x')).toThrow()
    expect(readdirSync(logsDir())).toEqual(['report-x.json.gz'])
    expect(existsSync(join(logsDir(), 'report-x.json.gz', 'in-the-way'))).toBe(true)
  })
})
