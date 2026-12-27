import { afterEach, describe, expect, it, vi } from 'vitest'
import fs, { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHmac, randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { inspect, promisify } from 'node:util'
import { configDir, serveSecretFile } from '../../src/paths.js'
import { ApiError, type Route } from '../../src/serve/router.js'
import { startServe, type ServeHandle, type ServeOptions } from '../../src/serve/server.js'
import { createSessions, loadSecret, localCall, WrongServerError, type Sessions } from '../../src/serve/session.js'
import { headOnly, noServices, otherProgram, own, post, send, wait } from './helpers.js'

const posix = process.platform !== 'win32'
const mode = (file: string) => statSync(file).mode & 0o777

describe('loadSecret', () => {
  it('creates 32 bytes only their owner can read, under the isolated test home, and reuses them', () => {
    const file = serveSecretFile()
    expect(file).toBe(join(configDir(), 'serve-secret'))
    expect(file).toContain(tmpdir().replace(/^\/private/, ''))
    expect(existsSync(file)).toBe(false)
    const secret = loadSecret()
    expect(secret).toHaveLength(32)
    if (posix) expect(mode(file)).toBe(0o600)
    expect(loadSecret()).toEqual(secret)
    expect(readFileSync(file)).toEqual(secret)
    expect(readdirSync(dirname(file))).toEqual(['serve-secret'])
  })

  it('makes a different secret for another file', () => {
    expect(loadSecret(join(configDir(), 'a'))).not.toEqual(loadSecret(join(configDir(), 'b')))
  })

  // An empty key still gives an HMAC, and one that anybody can compute.
  it.each([0, 31])('replaces a file of %d bytes rather than using it as a key', (size) => {
    const file = serveSecretFile()
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, Buffer.alloc(size))
    const secret = loadSecret()
    expect(secret).toHaveLength(32)
    expect(secret.equals(Buffer.alloc(32))).toBe(false)
    expect(loadSecret()).toEqual(secret)
    if (posix) expect(mode(file)).toBe(0o600)
  })

  // N-11. Whoever read it while it was open can prove themselves with it for
  // as long as it is the secret, so taking the access back is not enough.
  it.skipIf(!posix).each([0o644, 0o640, 0o602])('replaces a secret that others could reach (mode %o)', (open) => {
    const known = loadSecret()
    chmodSync(serveSecretFile(), open)
    const secret = loadSecret()
    expect(secret).toHaveLength(32)
    expect(secret).not.toEqual(known)
    expect(mode(serveSecretFile())).toBe(0o600)
    expect(loadSecret()).toEqual(secret)
    expect(readdirSync(configDir())).toEqual(['serve-secret'])
  })
})

// Some disks, as Windows' own seen from WSL, call every file open to all and
// do not change that.
describe.skipIf(!posix)('loadSecret, on a disk that keeps no modes', () => {
  const { statSync: realStat } = fs
  afterEach(() => {
    fs.statSync = realStat
    syncBuiltinESMExports()
  })

  it('stops with the name of the file rather than using a secret others can read', () => {
    fs.statSync = ((path: string, options?: object) => {
      const found = realStat(path, options)
      return found && Object.assign(found, { mode: 0o100777 })
    }) as typeof realStat
    syncBuiltinESMExports()
    for (let i = 0; i < 2; i++) expect(() => loadSecret()).toThrow(serveSecretFile())
  })
})

const secret = Buffer.alloc(32, 7)
const otherSecret = Buffer.alloc(32, 8)
const hmac = (key: Buffer, text: string) => createHmac('sha256', key).update(text).digest('base64url')
const clientProof = (key: Buffer, nonce: string) => `${nonce}.${hmac(key, `polyglots-serve-client-v1:${nonce}`)}`
const tokenOf = (sessions: Sessions) => sessions.redeem(sessions.issueCode())!

describe('createSessions', () => {
  // The port is fixed, so while no server runs another user of the computer
  // can listen on it and read what the page has stored. What it stored must
  // be worth nothing by then.
  it('makes a token of its own each time, so one from an earlier server is refused', () => {
    const [before, after] = [createSessions(secret), createSessions(secret)]
    const token = tokenOf(before)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(before.valid(token)).toBe(true)
    expect(after.valid(token)).toBe(false)
    expect(after.valid(hmac(secret, 'polyglots-serve-session-v1'))).toBe(false)
  })

  it('refuses any other token', () => {
    const sessions = createSessions(secret)
    const token = tokenOf(sessions)
    for (const bad of [undefined, '', 'x', token.slice(1), `${token}x`, 'é'.repeat(43)]) expect(sessions.valid(bad)).toBe(false)
  })

  it('gives the token for a code once', () => {
    const sessions = createSessions(secret)
    const code = sessions.issueCode()
    expect(code).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(sessions.issueCode()).not.toBe(code)
    expect(sessions.valid(sessions.redeem(code))).toBe(true)
    expect(sessions.redeem(code)).toBeUndefined()
    expect(sessions.redeem('nope')).toBeUndefined()
  })

  // N-12: a lookup compares its keys byte by byte, in a time that says how
  // far a guess was right.
  it('never looks a code up by its own text', () => {
    const sessions = createSessions(secret)
    const spies = (['get', 'has', 'set', 'delete'] as const).map((name) => vi.spyOn(Map.prototype, name))
    let code: string
    let keys: unknown[]
    try {
      code = sessions.issueCode()
      expect(sessions.redeem(code)).toBeDefined()
      keys = spies.flatMap((spy) => spy.mock.calls.map((call) => call[0] as unknown))
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
    expect(keys.length).toBeGreaterThan(0)
    expect(keys).not.toContain(code)
  })

  it('stops taking a code, and a proof, after 60 seconds', () => {
    let now = 1000
    const sessions = createSessions(secret, () => now)
    const [early, late] = [sessions.issueCode(), sessions.issueCode()]
    const [earlyNonce, lateNonce] = [sessions.challenge('a').nonce, sessions.challenge('b').nonce]
    now += 59_999
    expect(sessions.redeem(early)).toBeDefined()
    expect(sessions.validProof(clientProof(secret, earlyNonce))).toBe(true)
    now += 1
    expect(sessions.redeem(late)).toBeUndefined()
    expect(sessions.validProof(clientProof(secret, lateNonce))).toBe(false)
  })

  it('keeps a bounded number of open challenges, since anybody may ask for one', () => {
    const sessions = createSessions(secret)
    const first = sessions.challenge('x').nonce
    for (let i = 0; i < 1000; i++) sessions.challenge('x')
    expect(sessions.validProof(clientProof(secret, first))).toBe(false)
    expect(sessions.validProof(clientProof(secret, sessions.challenge('x').nonce))).toBe(true)
  })
})

describe('the session, on the wire', () => {
  let server: ServeHandle | undefined
  let session: Record<string, string>

  async function start(routes: Route[], opts: Partial<ServeOptions> = {}): Promise<number> {
    const sessions = opts.sessions ?? createSessions(secret)
    session = { 'x-polyglots-session': tokenOf(sessions) }
    server = await startServe({
      port: 0,
      routes,
      services: noServices,
      sessions,
      assets: { index: Buffer.from('page'), get: () => undefined },
      ...opts,
    })
    return server.port
  }

  afterEach(async () => {
    await server?.close()
    server = undefined
  })

  const clientNonce = (port: number) => `${port}.${randomBytes(24).toString('base64url')}`
  async function challenge(port: number): Promise<{ nonce: string; proof: string }> {
    return JSON.parse((await send(port, `/api/session/challenge?client=${clientNonce(port)}`)).body) as { nonce: string; proof: string }
  }

  it('answers 401 to a route that is not open, for every token but the right one', async () => {
    const handler = vi.fn(() => 'in')
    const port = await start([
      { method: 'GET', path: '/api/x', handler },
      { method: 'POST', path: '/api/x', handler },
    ])
    const token = session['x-polyglots-session']!
    const other = tokenOf(createSessions(secret))
    for (const headers of [{}, { 'x-polyglots-session': '' }, { 'x-polyglots-session': other }, { cookie: `x-polyglots-session=${token}` }]) {
      expect((await send(port, '/api/x', { headers: headers as Record<string, string> })).status).toBe(401)
      expect((await post(port, '/api/x', {}, headers as Record<string, string>)).status).toBe(401)
    }
    expect((await send(port, `/api/x?x-polyglots-session=${token}`)).status).toBe(401)
    expect(handler).not.toHaveBeenCalled()
    expect((await send(port, '/api/x', { headers: session })).body).toBe('"in"')
    expect((await post(port, '/api/x', {}, session)).body).toBe('"in"')
  })

  it('does not say which routes there are without a session', async () => {
    const port = await start([{ method: 'PUT', path: '/api/x', handler: () => 1 }])
    expect((await send(port, '/api/nope')).status).toBe(401)
    expect((await send(port, '/api/x')).status).toBe(401)
    expect((await send(port, '/api/nope', { headers: session })).status).toBe(404)
    expect((await send(port, '/api/x', { headers: session })).status).toBe(405)
  })

  it('checks the fences, then the session, then the body', async () => {
    const handler = vi.fn()
    const port = await start([{ method: 'POST', path: '/api/x', handler }])
    const huge = { 'content-length': String(50 * 1024 * 1024) }
    // No session and too large: the origin is what is refused.
    expect(await headOnly(port, '/api/x', { ...own(port), ...huge, origin: 'http://evil.example' })).toContain(' 403 ')
    // The right session does not make up for a fence.
    expect(await headOnly(port, '/api/x', { ...own(port), ...session, origin: 'http://evil.example' })).toContain(' 403 ')
    // Its own page with no session, a body too large or never sent, JSON or an upload.
    expect(await headOnly(port, '/api/x', { ...own(port), ...huge })).toContain(' 401 ')
    expect(await headOnly(port, '/api/x', own(port))).toContain(' 401 ')
    expect(await headOnly(port, '/api/x', { ...own(port), 'content-type': 'application/octet-stream' })).toContain(' 401 ')
    // Only with both is the body looked at.
    expect(await headOnly(port, '/api/x', { ...own(port), ...session, ...huge })).toContain(' 413 ')
    expect(handler).not.toHaveBeenCalled()
  })

  it('answers the page and health without a session', async () => {
    const port = await start([])
    expect((await send(port, '/')).status).toBe(200)
    expect((await send(port, '/api/health')).status).toBe(200)
  })

  it('exchanges a code for the token once, and 401 for anything else', async () => {
    const sessions = createSessions(secret)
    const port = await start([], { sessions })
    const code = sessions.issueCode()
    const res = await post(port, '/api/session', { code })
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { token: session['x-polyglots-session'] }])
    for (const body of [{ code }, { code: 'nope' }, { code: 1 }, {}, null, 'x']) {
      expect((await post(port, '/api/session', body)).status).toBe(401)
    }
  })

  it('answers a challenge with proof that it knows the secret, for its own port only', async () => {
    const port = await start([])
    const client = clientNonce(port)
    const res = await send(port, `/api/session/challenge?client=${client}`)
    const { nonce, proof } = JSON.parse(res.body) as { nonce: string; proof: string }
    expect(res.status).toBe(200)
    expect(proof).toBe(hmac(secret, `polyglots-serve-server-v1:${client}`))
    expect((await challenge(port)).nonce).not.toBe(nonce)
    // The last one is what a program on another port would pass on, to have
    // this server prove itself in its place.
    for (const bad of ['', '?client=', '?client=x', `?client=${port}.short`, `?client=${port}.${'x'.repeat(500)}`, `?client=${clientNonce(port + 1)}`]) {
      expect((await send(port, `/api/session/challenge${bad}`)).status).toBe(400)
    }
  })

  it('gives a code for a proof, once, and not for a session', async () => {
    const port = await start([])
    const proof = { 'x-polyglots-proof': clientProof(secret, (await challenge(port)).nonce) }
    const res = await post(port, '/api/session/code', {}, proof)
    expect(res.status).toBe(200)
    const { code } = JSON.parse(res.body) as { code: string }
    expect(JSON.parse((await post(port, '/api/session', { code })).body)).toEqual({ token: session['x-polyglots-session'] })
    expect((await post(port, '/api/session/code', {}, proof)).status).toBe(401)
    expect((await post(port, '/api/session/code', {}, session)).status).toBe(401)
    expect((await post(port, '/api/session/code', {})).status).toBe(401)
  })

  it('refuses a proof made with another secret, for a nonce it did not give, or of the wrong kind', async () => {
    const port = await start([])
    const asked = await challenge(port)
    const wrong = await challenge(port)
    for (const proof of [
      '',
      'x',
      asked.nonce,
      clientProof(otherSecret, wrong.nonce),
      // One wrong try uses the nonce up.
      clientProof(secret, wrong.nonce),
      clientProof(secret, 'made-up'),
      `${asked.nonce}.${asked.proof}`,
    ]) {
      expect((await post(port, '/api/session/code', {}, { 'x-polyglots-proof': proof })).status).toBe(401)
    }
  })

  it('takes a proof only where the route is local, before the body is read', async () => {
    const handler = vi.fn(() => 'in')
    const port = await start([
      { method: 'POST', path: '/api/stop', local: true, handler },
      { method: 'POST', path: '/api/x', handler },
    ])
    const fresh = async () => ({ 'x-polyglots-proof': clientProof(secret, (await challenge(port)).nonce) })
    expect((await post(port, '/api/x', {}, await fresh())).status).toBe(401)
    expect((await post(port, '/api/stop', {}, session)).status).toBe(401)
    expect(await headOnly(port, '/api/stop', { ...own(port), ...session })).toContain(' 401 ')
    expect(handler).not.toHaveBeenCalled()
    expect((await post(port, '/api/stop', {}, await fresh())).body).toBe('"in"')
  })

  describe('localCall', () => {
    it('calls a local route of the running server and gives its answer', async () => {
      const port = await start([
        { method: 'POST', path: '/api/echo', local: true, handler: ({ body }) => ({ body }) },
        {
          method: 'POST',
          path: '/api/stop',
          local: true,
          handler: () => {
            throw new ApiError(409, 'A run is going.')
          },
        },
      ])
      expect(await localCall(port, secret, 'POST', '/api/echo', { a: 1 })).toEqual({ body: { a: 1 } })
      const { code } = (await localCall(port, secret, 'POST', '/api/session/code')) as { code: string }
      expect((await post(port, '/api/session', { code })).status).toBe(200)
      await expect(localCall(port, secret, 'POST', '/api/stop')).rejects.toMatchObject({ status: 409, message: 'A run is going.' })
    })

    it.each([
      ['a wrong proof', 200, JSON.stringify({ nonce: 'n', proof: hmac(otherSecret, 'x') })],
      ['no proof', 200, JSON.stringify({ polyglots: true })],
      ['null', 200, 'null'],
      ['a page', 200, '<html>'],
      ['a 404', 404, '{}'],
    ])('sends nothing more to a server that answers with %s', async (_, status, answer) => {
      const other = await otherProgram((_req, res) => void res.writeHead(status).end(answer))
      try {
        await expect(localCall(other.port, secret, 'POST', '/api/session/code', { private: 1 })).rejects.toBeInstanceOf(WrongServerError)
        expect(other.asked).toHaveLength(1)
        expect(other.asked[0]).toMatch(/^\/api\/session\/challenge\?client=\d+\.[\w-]+$/)
      } finally {
        await other.close()
      }
    })

    it('N-14: stops reading a server that has not proved itself after a few KiB', async () => {
      let sent = 0
      const other = await otherProgram((_req, res) => {
        res.writeHead(200)
        const more = (): void => {
          if (res.destroyed) return
          sent += 1024
          res.write('x'.repeat(1024))
          setTimeout(more, 1)
        }
        more()
      })
      try {
        await expect(localCall(other.port, secret, 'POST', '/api/session/code')).rejects.toBeInstanceOf(WrongServerError)
        expect(sent).toBeLessThan(1024 * 1024)
      } finally {
        await other.close()
      }
    })

    // N-13. Node reads these when it starts, so it takes a process of its own.
    it('N-13: goes to the server itself, whatever proxy the environment names', async () => {
      const port = await start([{ method: 'POST', path: '/api/echo', local: true, handler: ({ body }) => body }])
      const proxy = await otherProgram((_req, res) => void res.writeHead(502).end())
      const script = join(configDir(), 'call.mts')
      mkdirSync(configDir(), { recursive: true })
      writeFileSync(
        script,
        `import { localCall } from ${JSON.stringify(new URL('../../src/serve/session.ts', import.meta.url).href)}
         console.log(JSON.stringify(await localCall(${port}, Buffer.alloc(32, 7), 'POST', '/api/echo', { a: 1 })))`,
      )
      const address = `http://127.0.0.1:${proxy.port}`
      const env = { ...process.env, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: address, http_proxy: address, NO_PROXY: '', no_proxy: '' }
      try {
        const { stdout } = await promisify(execFile)(process.execPath, [createRequire(import.meta.url).resolve('tsx/cli'), script], { env })
        expect(stdout.trim()).toBe('{"a":1}')
        expect(proxy.asked).toEqual([])
      } finally {
        await proxy.close()
      }
    })

    it('throws the same for a running server that has another secret', async () => {
      const port = await start([])
      await expect(localCall(port, otherSecret, 'POST', '/api/session/code')).rejects.toThrow(`Something else answers on port ${port}`)
    })

    // A program on the usual port, passing everything on to the real server
    // on another, would otherwise be handed the code it asks for.
    it('is not fooled by a program that passes the challenge on to the real server', async () => {
      const real = await start([])
      const answers: number[] = []
      const relay = await otherProgram((req, res) => {
        void send(real, req.url ?? '').then((answer) => {
          answers.push(answer.status)
          res.writeHead(answer.status).end(answer.body)
        })
      })
      try {
        await expect(localCall(relay.port, secret, 'POST', '/api/session/code')).rejects.toBeInstanceOf(WrongServerError)
        expect(answers).toEqual([400])
      } finally {
        await relay.close()
      }
    })
  })

  describe('a sign-in the page asks for', () => {
    it('opens an address with a code, and keeps the code out of the answer', async () => {
      const urls: string[] = []
      const port = await start([], { openSignIn: async (url) => void urls.push(url) })
      const res = await post(port, '/api/session/request', {})
      expect([res.status, res.body]).toEqual([200, '{"opened":true}'])
      expect(urls).toHaveLength(1)
      const url = new URL(urls[0]!)
      expect(url.origin + url.pathname).toBe(`http://127.0.0.1:${port}/auth`)
      expect((await post(port, '/api/session', { code: url.searchParams.get('code') })).status).toBe(200)
    })

    it('opens one in 10 seconds, whoever asks', async () => {
      let now = 0
      const openSignIn = vi.fn()
      const port = await start([], { openSignIn, sessions: createSessions(secret, () => now) })
      const ask = async (headers = {}) => (await post(port, '/api/session/request', {}, headers)).status
      expect(await Promise.all([ask(), ask(), ask(session)]).then((all) => all.sort())).toEqual([200, 429, 429])
      now = 9_999
      expect(await ask()).toBe(429)
      now = 10_000
      expect(await ask()).toBe(200)
      expect(openSignIn).toHaveBeenCalledTimes(2)
    })

    it('says so when nothing was opened, and does not repeat the error, which can hold the address', async () => {
      let port = await start([])
      expect((await post(port, '/api/session/request', {})).body).toBe('{"opened":false}')
      await server!.close()
      const onError = vi.fn()
      port = await start([], { onError, openSignIn: (url) => Promise.reject(new Error(`cannot open ${url}`)) })
      expect((await post(port, '/api/session/request', {})).body).toBe('{"opened":false}')
      expect(onError).toHaveBeenCalledTimes(1)
      // N-18: the caller prints it, and a terminal is logged.
      const said = onError.mock.calls[0]![0] as Error
      expect(said.message).toBe(`cannot open http://127.0.0.1:${port}/auth?code=[code]`)
      expect(inspect(said, { showHidden: true, depth: 9 })).not.toMatch(/code=[^[]/)
    })

    it('is behind the fences', async () => {
      const openSignIn = vi.fn()
      const port = await start([], { openSignIn })
      expect((await post(port, '/api/session/request', {}, { origin: 'http://evil.example' })).status).toBe(403)
      expect((await send(port, '/api/session/request')).status).toBe(401)
      expect(openSignIn).not.toHaveBeenCalled()
    })
  })

  it('never sends the secret, in either direction', async () => {
    const random = randomBytes(32)
    const sessions = createSessions(random)
    const port = await start([], { sessions, openSignIn: () => {} })
    const seen: unknown[] = []
    // Both ends are in this process, so what either writes passes here.
    const wire = vi.spyOn(Socket.prototype, 'write')
    let code: string
    try {
      ;({ code } = (await localCall(port, random, 'POST', '/api/session/code', {})) as { code: string })
      seen.push(...wire.mock.calls.map(([data]) => String(data)))
    } finally {
      wire.mockRestore()
    }
    expect(seen.join('')).toContain('x-polyglots-proof')
    expect(seen.join('')).toContain(code)
    seen.push(await post(port, '/api/session', { code }), await post(port, '/api/session', { code }))
    seen.push(await post(port, '/api/session/request', {}), await post(port, '/api/session/code', {}))
    seen.push(await send(port, '/'), await send(port, '/api/health'), await send(port, '/api/session/challenge'), await challenge(port))
    const all = JSON.stringify(seen)
    for (const form of ['hex', 'base64', 'base64url'] as const) expect(all).not.toContain(random.toString(form).replace(/=+$/, ''))
  })

  // Otherwise the server could stop between the code and the page it opens.
  it('starts the idle wait again on a request with a session, and on no other', async () => {
    const port = await start([{ method: 'GET', path: '/api/x', handler: () => 1 }], { idleMs: 1000 })
    let ended = false
    void server!.done.then(() => (ended = true))
    for (let i = 0; i < 15; i++) {
      await wait(100)
      await send(port, '/api/x', { headers: session })
    }
    expect(ended).toBe(false)
    const deadline = Date.now() + 10_000
    while (!ended && Date.now() < deadline) {
      await wait(50)
      await send(port, '/api/x')
      await send(port, '/api/health')
    }
    expect(ended).toBe(true)
  })

  // N-17: the page may take a while to load, and the request that opened it
  // came from somebody unknown.
  it('starts the idle wait again when a code is redeemed, and not when a sign-in is asked for', async () => {
    const sessions = createSessions(secret)
    const codes = Array.from({ length: 15 }, () => sessions.issueCode())
    const port = await start([], { idleMs: 1000, sessions, openSignIn: () => {} })
    let ended = false
    void server!.done.then(() => (ended = true))
    for (const code of codes) {
      await wait(100)
      expect((await post(port, '/api/session', { code })).status).toBe(200)
    }
    expect(ended).toBe(false)
    const deadline = Date.now() + 10_000
    while (!ended && Date.now() < deadline) {
      await wait(50)
      await post(port, '/api/session/request', {})
      await post(port, '/api/session', { code: codes[0] })
    }
    expect(ended).toBe(true)
  })
})
