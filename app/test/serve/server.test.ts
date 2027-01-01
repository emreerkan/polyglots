import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createConnection, Server, type AddressInfo } from 'node:net'
import { serveFile } from '../../src/paths.js'
import { createBusy } from '../../src/serve/busy.js'
import { ApiError, type Route } from '../../src/serve/router.js'
import { SERVE_PORT, startServe, type ServeHandle, type ServeOptions, type WebAssets } from '../../src/serve/server.js'
import type { Services } from '../../src/serve/services.js'
import { createSessions } from '../../src/serve/session.js'
import * as wire from './helpers.js'
import { noServices, own, wait } from './helpers.js'

const INDEX = '<!doctype html><title>polyglots</title>'
const HTML = 'text/html; charset=utf-8'
const SCRIPT = 'text/javascript; charset=utf-8'
const FILES = new Map([
  ['/app.js', { body: Buffer.from('let a'), type: SCRIPT }],
  ['/embed/stats/index.html', { body: Buffer.from('the statistics'), type: HTML }],
  ['/embed/stats/stats.js', { body: Buffer.from('let b'), type: SCRIPT }],
])
const assets: WebAssets = { index: Buffer.from(INDEX), get: (path) => FILES.get(path) }

const sessions = createSessions(Buffer.alloc(32, 1))
const session = { 'x-polyglots-session': sessions.redeem(sessions.issueCode())! }

// Every request here has the session; session.test.ts is about the ones
// that do not.
const send: typeof wire.send = (port, path, opts = {}) => wire.send(port, path, { ...opts, headers: { ...session, ...opts.headers } })
const post: typeof wire.post = (port, path, body, headers) => wire.post(port, path, body, { ...session, ...headers })
const headOnly: typeof wire.headOnly = (port, path, headers, method) => wire.headOnly(port, path, { ...session, ...headers }, method)

let server: ServeHandle | undefined

async function start(routes: Route[] = [], opts: Partial<ServeOptions> = {}): Promise<number> {
  server = await startServe({ port: 0, routes, services: noServices, assets, sessions, ...opts })
  return server.port
}

afterEach(async () => {
  await server?.close()
  server = undefined
})

const settled = (p: Promise<unknown>, ms: number): Promise<boolean> => Promise.race([p.then(() => true), wait(ms).then(() => false)])

describe('the page', () => {
  it('listens on 127.0.0.1, on a fixed port unless told otherwise', async () => {
    const port = await start()
    expect(SERVE_PORT).toBe(29118)
    expect(port).toBeGreaterThan(0)
    expect(server!.url).toBe(`http://127.0.0.1:${port}/`)
  })

  // What the system says it is bound to. On 0.0.0.0 every other test passes,
  // and the whole network can ask.
  it('can be reached from this computer alone', async () => {
    const listen = vi.spyOn(Server.prototype, 'listen')
    try {
      const port = await start()
      const bound = listen.mock.contexts.map((one) => (one as Server).address() as AddressInfo)
      expect(bound).toEqual([{ address: '127.0.0.1', family: 'IPv4', port }])
    } finally {
      listen.mockRestore()
    }
  })

  it('serves the index for every path the page routes by itself', async () => {
    const port = await start()
    for (const path of ['/', '/review/12', '/auth?code=x', '/no/such/thing', '//api/health', '/api']) {
      const res = await send(port, path)
      expect([path, res.status, res.headers['content-type'], res.body]).toEqual([path, 200, 'text/html; charset=utf-8', INDEX])
    }
  })

  // A browser that is told nothing keeps a file for as long as it likes, and
  // would run the old page against the new server after an update.
  it('has the browser ask again for the page and its files each time', async () => {
    const port = await start()
    for (const path of ['/', '/review/12', '/app.js']) {
      expect([path, (await send(port, path)).headers['cache-control']]).toEqual([path, 'no-cache'])
    }
  })

  it('serves an asset with its own type', async () => {
    const port = await start()
    const res = await send(port, '/app.js?v=1')
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('text/javascript; charset=utf-8')
    expect(res.body).toBe('let a')
  })

  it('answers 405 to a write that is not to the API', async () => {
    const port = await start()
    expect((await post(port, '/', {})).status).toBe(405)
  })
})

describe('headers', () => {
  const common = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'x-polyglots': 'serve',
  }

  it('sends the common ones on every answer, a refusal and a handler that writes its own included', async () => {
    const port = await start([
      {
        method: 'GET',
        path: '/api/own',
        handler: ({ res }) => {
          res.writeHead(200, { 'content-type': 'text/plain' })
          res.end('own')
        },
      },
    ])
    for (const [path, headers, status] of [
      ['/', {}, 200],
      ['/app.js', {}, 200],
      ['/api/own', {}, 200],
      ['/api/nope', {}, 404],
      ['/', { host: 'evil.example' }, 421],
      ['/', { 'sec-fetch-site': 'cross-site' }, 403],
    ] as const) {
      const res = await send(port, path, { headers })
      expect(res.status).toBe(status)
      expect(res.headers).toMatchObject(common)
      expect(Object.keys(res.headers).filter((h) => h.startsWith('access-control'))).toEqual([])
    }
  })

  it('forbids storing an API answer, and pins what the document may load', async () => {
    const port = await start()
    expect((await send(port, '/api/health')).headers['cache-control']).toBe('no-store')
    expect((await send(port, '/')).headers['content-security-policy']).toBe(
      "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )
  })
})

// The statistics and the glossary editor are documents of their own, which the
// page shows in a frame. A frame's own request cannot carry the session, so a
// document here is one that anybody may read: it holds no data.
describe('a document to be shown inside the page', () => {
  const policy = async (port: number, path: string) => String((await send(port, path)).headers['content-security-policy'])

  it('is served at its folder, with its files, to whoever is past the fences', async () => {
    const port = await start()
    // With no session: wire.send, and not the one of this file.
    expect(await wire.send(port, '/embed/stats/')).toMatchObject({ status: 200, body: 'the statistics', headers: { 'content-type': HTML, 'cache-control': 'no-cache' } })
    expect((await wire.send(port, '/embed/stats/?theme=dark')).body).toBe('the statistics')
    expect(await wire.send(port, '/embed/stats/stats.js')).toMatchObject({ status: 200, body: 'let b', headers: { 'content-type': SCRIPT } })
    expect((await wire.send(port, '/embed/stats/', { headers: { host: 'evil.example' } })).status).toBe(421)
  })

  it('may be framed by this origin alone, and the page by nobody, and is else held to the same', async () => {
    const port = await start()
    const page = await policy(port, '/')
    expect(page).toContain("frame-ancestors 'none'")
    for (const path of ['/embed/stats/', '/embed/stats/index.html']) {
      expect(await policy(port, path)).toBe(page.replace("frame-ancestors 'none'", "frame-ancestors 'self'"))
    }
    // An inline script would run whatever a file name or a string brought in.
    expect(page).toContain("default-src 'self'")
    expect(page).not.toMatch(/script-src|default-src [^;]*unsafe/)
  })

  it('is not answered with the page when there is none, nor under an address of the page', async () => {
    const port = await start()
    for (const path of ['/embed/', '/embed/nope/', '/embed/stats', '/embed/stats/nope.js', '/embed/../app.js', '/embed/%73tats/', '/embed/stats/index.html/']) {
      const res = await send(port, path)
      expect([path, res.status, res.headers['content-type']]).toEqual([path, 404, 'application/json; charset=utf-8'])
      expect(res.body).not.toContain('<title>')
    }
    for (const path of ['/stats', '/stats/', '/glossary']) expect((await send(port, path)).body).toBe(INDEX)
  })

  it('takes no write, reads no body, and has no route', async () => {
    const port = await start()
    expect(await headOnly(port, '/embed/stats/', { ...own(port), 'content-length': String(50 * 1024 * 1024) })).toContain(' 405 ')
    const routes: Route[] = [{ method: 'GET', path: '/embed/stats/data', open: true, handler: () => 1 }]
    await expect(startServe({ port: 0, routes, services: noServices, assets, sessions })).rejects.toThrow('/embed/stats/data')
  })
})

describe('the API', () => {
  it('answers health with the version, the process and the runs going', async () => {
    const port = await start([], { version: '9.9.9', built: 5, runningJobs: () => 2 })
    const res = await send(port, '/api/health')
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ polyglots: true, version: '9.9.9', built: 5, pid: process.pid, runs: 2 })
  })

  it('counts no runs when nobody says how many', async () => {
    const port = await start()
    expect(JSON.parse((await send(port, '/api/health')).body)).toMatchObject({ runs: 0 })
  })

  it('hands a handler its params, query, body and services, and sends its value as JSON', async () => {
    const services = { ...noServices, version: 'x' } as Services
    const seen = vi.fn()
    const port = await start(
      [
        {
          method: 'POST',
          path: '/api/runs/:id/control',
          handler: async (ctx) => {
            seen(ctx.services)
            return { id: ctx.params.id, q: ctx.query.get('q'), body: ctx.body }
          },
        },
      ],
      { services },
    )
    const res = await post(port, '/api/runs/a%20b/control?q=1', { word: 'dur, çık' })
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(JSON.parse(res.body)).toEqual({ id: 'a b', q: '1', body: { word: 'dur, çık' } })
    expect(seen.mock.calls[0]![0]).toBe(services)
  })

  it('sends null for a handler with nothing to say, so every answer parses', async () => {
    const port = await start([{ method: 'DELETE', path: '/api/x', handler: () => undefined }])
    const res = await send(port, '/api/x', { method: 'DELETE', headers: own(port) })
    expect([res.status, res.body]).toEqual([200, 'null'])
  })

  it('answers 404 for no such path and 405 for another method, naming the ones there are', async () => {
    const port = await start([{ method: 'PUT', path: '/api/runs/:id', handler: () => 1 }])
    for (const path of ['/api/nope', '/api/runs', '/api/runs/', '/api/runs/1/2', '/api/runs/%ZZ', '/api/']) {
      expect([path, (await send(port, path)).status]).toEqual([path, 404])
    }
    const res = await send(port, '/api/runs/1')
    expect([res.status, res.headers.allow]).toEqual([405, 'PUT'])
  })

  it('refuses to start with a route outside /api/, which no fence of the API would cover', async () => {
    await expect(startServe({ port: 0, routes: [{ method: 'GET', path: '/stats', handler: () => 1 }], services: noServices, assets, sessions })).rejects.toThrow('/stats')
  })

  it('answers an ApiError with its status and words', async () => {
    const port = await start([
      {
        method: 'GET',
        path: '/api/x',
        handler: () => {
          throw new ApiError(409, 'A run is going.')
        },
      },
    ])
    const res = await send(port, '/api/x')
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { message: 'A run is going.' }])
  })

  it('answers any other error with 500 and reports it', async () => {
    const onError = vi.fn()
    const port = await start([{ method: 'GET', path: '/api/x', handler: () => Promise.reject(new Error('disk full')) }], { onError })
    const res = await send(port, '/api/x')
    expect([res.status, JSON.parse(res.body)]).toEqual([500, { message: 'disk full' }])
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'disk full' }))
  })

  it('says it without a path or a key, and reports the whole of it', async () => {
    const onError = vi.fn()
    const message = "ENOSPC: open '/srv/of jane/a.po' with sk-proj-Ab12Cd34Ef56Gh78Ij90"
    const port = await start([{ method: 'GET', path: '/api/x', handler: () => Promise.reject(new Error(message)) }], { onError })
    expect(JSON.parse((await send(port, '/api/x')).body)).toEqual({ message: "ENOSPC: open 'a.po' with [redacted]" })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message }))
  })
})

// N-15: the words of an error can hold a path in the person's home folder.
describe('an unexpected error, and who asked', () => {
  const broken = () => Promise.reject(new Error('cannot read /Users/me/x'))

  it('keeps its words from a caller who did not have to say who they are', async () => {
    const onError = vi.fn()
    const port = await start([{ method: 'GET', path: '/api/x', open: true, handler: broken }], {
      onError,
      assets: {
        index: Buffer.from(INDEX),
        get: () => {
          throw new Error('cannot read /Users/me/x')
        },
      },
    })
    for (const path of ['/api/x', '/app.js']) {
      const res = await send(port, path)
      expect([res.status, JSON.parse(res.body)]).toEqual([500, { message: 'Something went wrong in polyglots.' }])
    }
    expect(onError).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'cannot read /Users/me/x' }))
  })

  it('still answers a refusal of an open route in its own words', async () => {
    const port = await start([
      {
        method: 'GET',
        path: '/api/x',
        open: true,
        handler: () => {
          throw new ApiError(409, 'Not now.')
        },
      },
    ])
    expect(JSON.parse((await send(port, '/api/x')).body)).toEqual({ message: 'Not now.' })
  })
})

// N-19: node answers 100 by itself, before any code of ours has run.
describe('a request that waits to be told to send its body', () => {
  const expecting = { expect: '100-continue' }

  it('is refused by the fences and the session with no 100 before it', async () => {
    const handler = vi.fn()
    const port = await start([{ method: 'POST', path: '/api/x', handler }])
    expect(await headOnly(port, '/api/x', { ...own(port), ...expecting, origin: 'http://evil.example' })).toContain(' 403 ')
    expect(await headOnly(port, '/api/x', { ...own(port), ...expecting, 'x-polyglots-session': 'no' })).toContain(' 401 ')
    expect(await headOnly(port, '/api/nope', { ...own(port), ...expecting })).toContain(' 404 ')
    expect(await headOnly(port, '/api/x', { ...own(port), ...expecting, 'content-length': String(9 * 1024 * 1024) })).toContain(' 413 ')
    expect(handler).not.toHaveBeenCalled()
  })

  it.each(['application/json', 'application/octet-stream'])('is told to go on once it is let in (%s)', async (type) => {
    const port = await start([
      {
        method: 'POST',
        path: '/api/x',
        handler: async ({ req, body }) => {
          if (body !== undefined) return body
          let text = ''
          for await (const chunk of req) text += String(chunk)
          return text
        },
      },
    ])
    const answer = await new Promise<string>((resolve, reject) => {
      const headers = { ...session, ...own(port), ...expecting, 'content-type': type, 'content-length': '3' }
      const req = request({ host: '127.0.0.1', port, path: '/api/x', method: 'POST', headers, agent: false }, (res) => {
        res.setEncoding('utf8')
        res.once('data', resolve)
      })
      req.on('error', reject)
      // Sent only when told: without the 100 this waits for ever.
      req.once('continue', () => req.end('"a"'))
      req.flushHeaders()
    })
    expect(JSON.parse(answer)).toBe(type === 'application/json' ? 'a' : '"a"')
  })
})

describe('bodies', () => {
  const echo: Route = { method: 'POST', path: '/api/echo', handler: ({ body }) => ({ got: typeof body === 'string' ? body.length : body }) }
  const MiB = 1024 * 1024

  it('takes JSON up to 1 MiB and answers 413 above it, whether or not the length was declared', async () => {
    const port = await start([echo])
    const fits = JSON.stringify('x'.repeat(MiB - 2))
    const headers = own(port)
    expect(JSON.parse((await send(port, '/api/echo', { method: 'POST', headers, body: fits })).body)).toEqual({ got: MiB - 2 })
    expect((await headOnly(port, '/api/echo', { ...headers, 'content-length': String(MiB + 1) }))).toBe('HTTP/1.1 413 Payload Too Large')

    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/api/echo', method: 'POST', headers: { ...session, ...headers, 'transfer-encoding': 'chunked' }, agent: false }, (res) => {
        resolve(res.statusCode ?? 0)
        req.destroy()
      })
      req.on('error', reject)
      // Never ended: the refusal must not wait for the end of a body that is
      // already too long.
      req.write('x'.repeat(MiB + 1))
    })
    expect(status).toBe(413)
  })

  it('answers 400 to a body that is not JSON, and gives none as undefined', async () => {
    const port = await start([echo])
    expect((await send(port, '/api/echo', { method: 'POST', headers: own(port), body: '{' })).status).toBe(400)
    expect(JSON.parse((await send(port, '/api/echo', { method: 'POST', headers: own(port) })).body)).toEqual({})
  })

  it('leaves the bytes of an upload to the handler, unread', async () => {
    const port = await start([
      {
        method: 'POST',
        path: '/api/files',
        handler: async ({ req, body }) => {
          let text = ''
          for await (const chunk of req) text += String(chunk)
          return { body: body ?? 'none', text }
        },
      },
    ])
    const headers = { ...own(port), 'content-type': 'application/octet-stream' }
    const res = await send(port, '/api/files', { method: 'POST', headers, body: '\u0000bytes' })
    expect(JSON.parse(res.body)).toEqual({ body: 'none', text: '\u0000bytes' })
  })
})

describe('the fences, on the wire', () => {
  it('refuses before the body is read, and never calls the handler', async () => {
    const handler = vi.fn()
    const port = await start([{ method: 'POST', path: '/api/x', open: true, handler }])
    const huge = { 'content-length': String(50 * 1024 * 1024) }
    expect(await headOnly(port, '/api/x', { ...own(port), ...huge, host: 'evil.example' })).toContain(' 421 ')
    expect(await headOnly(port, '/api/x', { ...own(port), ...huge, origin: 'http://evil.example' })).toContain(' 403 ')
    expect(await headOnly(port, '/api/x', { ...own(port), ...huge, 'sec-fetch-site': 'cross-site' })).toContain(' 403 ')
    expect(await headOnly(port, '/api/x', { ...own(port), ...huge, 'content-type': 'text/plain' })).toContain(' 415 ')
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('the idle stop', () => {
  const stream: Route = {
    method: 'GET',
    path: '/api/stream',
    handler: (ctx) => {
      ctx.countAsOpenPage()
      ctx.res.writeHead(200, { 'content-type': 'text/event-stream' })
      ctx.res.write(': open\n\n')
    },
  }

  it('ends after idleMs with nothing going on, and leaves the closing to the caller', async () => {
    const port = await start([], { idleMs: 100 })
    await server!.done
    expect((await send(port, '/api/health')).status).toBe(200)
  })

  it('waits 30 minutes when nobody says how long', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
    try {
      await start()
      vi.advanceTimersByTime(29 * 60_000)
      expect(await settled(server!.done, 20)).toBe(false)
      vi.advanceTimersByTime(3 * 60_000)
      await server!.done
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits while a stream is open, and only for the streams that say so', async () => {
    const port = await start([stream], { idleMs: 150 })
    const req = request({ host: '127.0.0.1', port, path: '/api/stream', headers: session, agent: false })
    req.on('error', () => {})
    await new Promise<void>((resolve) => {
      req.on('response', (res) => res.once('data', () => resolve()))
      req.end()
    })
    expect(await settled(server!.done, 600)).toBe(false)
    req.destroy()
    await server!.done
  })

  // A handler can await before it calls, and the page can be gone by then.
  // Counted after its close event, the stream would hold the server for good.
  it('does not count a stream whose page left before it was counted', async () => {
    let counted!: () => void
    const late = new Promise<void>((r) => (counted = r))
    const port = await start(
      [
        {
          method: 'GET',
          path: '/api/stream',
          handler: async (ctx) => {
            await new Promise((r) => ctx.res.once('close', r))
            ctx.countAsOpenPage()
            counted()
          },
        },
      ],
      { idleMs: 150 },
    )
    const req = request({ host: '127.0.0.1', port, path: '/api/stream', headers: session, agent: false })
    req.on('error', () => {})
    req.end()
    await wait(50)
    req.destroy()
    await late
    await server!.done
  })

  it('waits while a job runs, and gives the whole time again when it ends', async () => {
    let runs = 1
    await start([], { idleMs: 600, runningJobs: () => runs })
    expect(await settled(server!.done, 900)).toBe(false)
    runs = 0
    const ended = performance.now()
    await server!.done
    expect(performance.now() - ended).toBeGreaterThan(300)
  })

  // An import or an install is no job, and to end the server cuts it off.
  it('waits while something else is under way in the server', async () => {
    const busy = createBusy()
    let end!: () => void
    const work = busy.while(() => new Promise<void>((resolve) => (end = resolve)))
    const port = await start([], { idleMs: 300, services: { ...noServices, busy } })
    expect(await settled(server!.done, 700)).toBe(false)
    // It is not a run, and a command says that number to a person.
    expect(JSON.parse((await send(port, '/api/health')).body)).toMatchObject({ runs: 0 })
    end()
    await work
    await server!.done
  })

  // N-16: the count is read from a database that another process can hold.
  it('takes a count it cannot read for a run, and says why once', async () => {
    const onError = vi.fn()
    let locked = true
    const port = await start([], {
      idleMs: 300,
      onError,
      runningJobs: () => {
        if (locked) throw new Error('database is locked')
        return 0
      },
    })
    expect(await settled(server!.done, 700)).toBe(false)
    const health = await send(port, '/api/health')
    expect([health.status, JSON.parse(health.body)]).toEqual([200, expect.objectContaining({ runs: 1 })])
    expect(onError.mock.calls).toEqual([[expect.objectContaining({ message: 'database is locked' })]])
    locked = false
    await server!.done
  })

  it('waits while it is told to stay, and counts from when that ends', async () => {
    let stays = true
    await start([], { idleMs: 150, staysUp: () => stays })
    expect(await Promise.race([server!.done.then(() => 'over'), wait(400).then(() => 'on')])).toBe('on')
    stays = false
    expect(await Promise.race([server!.done.then(() => 'over'), wait(1500).then(() => 'on')])).toBe('over')
  })

  it('never ends when told so', async () => {
    await start([], { idleMs: false })
    expect(await settled(server!.done, 200)).toBe(false)
  })
})

describe('a handler that stops the server', () => {
  it('is told how many runs go, and has its answer sent before done resolves', async () => {
    const port = await start(
      [{ method: 'POST', path: '/api/stop', handler: ({ runningJobs, stopServer }) => (stopServer(), { runs: runningJobs() }) }],
      { runningJobs: () => 3 },
    )
    const closed = server!.done.then(() => server!.close())
    const res = await post(port, '/api/stop', {})
    expect([res.status, res.body]).toEqual([200, '{"runs":3}'])
    await closed
  })
})

describe('starting and closing', () => {
  it('records where it runs in a file only its owner reads, and removes it on close', async () => {
    const port = await start([], { version: '9.9.9' })
    expect(JSON.parse(readFileSync(serveFile(), 'utf8'))).toEqual({ port, pid: process.pid, version: '9.9.9' })
    if (process.platform !== 'win32') expect(statSync(serveFile()).mode & 0o777).toBe(0o600)
    await server!.close()
    expect(existsSync(serveFile())).toBe(false)
  })

  it('leaves a record that another server has since written', async () => {
    await start()
    const other = JSON.stringify({ port: 1, pid: 2, version: '1.0.0' })
    writeFileSync(serveFile(), other)
    await server!.close()
    expect(readFileSync(serveFile(), 'utf8')).toBe(other)
  })

  it('fails with EADDRINUSE when the port is taken, and leaves the record of the server there', async () => {
    const port = await start()
    await expect(startServe({ port, routes: [], services: noServices, assets, sessions })).rejects.toMatchObject({ code: 'EADDRINUSE' })
    expect(JSON.parse(readFileSync(serveFile(), 'utf8'))).toMatchObject({ port })
  })

  it('closes with a keep-alive socket open, more than once, and resolves done', async () => {
    const port = await start()
    const socket = createConnection(port, '127.0.0.1')
    await new Promise((r) => socket.once('connect', r))
    socket.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: keep-alive\r\n\r\n`)
    await new Promise((r) => socket.once('data', r))
    expect(await settled(server!.close(), 2000)).toBe(true)
    await server!.close()
    await server!.done
    await expect(send(port, '/')).rejects.toThrow()
    socket.destroy()
  })
})
