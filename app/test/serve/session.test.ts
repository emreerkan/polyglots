import { afterEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { configDir, serveSecretFile } from '../../src/paths.js'
import type { Route } from '../../src/serve/router.js'
import { startServe, type ServeHandle, type ServeOptions } from '../../src/serve/server.js'
import { createSessions, loadSecret, tokenFor } from '../../src/serve/session.js'
import { headOnly, own, post, send, wait } from './helpers.js'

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

  it.skipIf(!posix)('takes back the access a copy or a restore gave to others', () => {
    const secret = loadSecret()
    chmodSync(serveSecretFile(), 0o644)
    expect(loadSecret()).toEqual(secret)
    expect(mode(serveSecretFile())).toBe(0o600)
  })
})

describe('createSessions', () => {
  const secret = Buffer.alloc(32, 7)

  it('derives the token from the secret alone, so another process with the file computes the same one', () => {
    const token = tokenFor(secret)
    expect(token).toBe(createHmac('sha256', secret).update('polyglots-serve-session-v1').digest('base64url'))
    expect(createSessions(secret).valid(token)).toBe(true)
  })

  it('refuses any other token, one from another secret included', () => {
    const sessions = createSessions(secret)
    const token = tokenFor(secret)
    for (const bad of [undefined, '', 'x', token.slice(1), `${token}x`, 'é'.repeat(43), tokenFor(Buffer.alloc(32, 8))]) {
      expect(sessions.valid(bad)).toBe(false)
    }
  })

  it('gives the token for a code once', () => {
    const sessions = createSessions(secret)
    const code = sessions.issueCode()
    expect(code).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(sessions.issueCode()).not.toBe(code)
    expect(sessions.redeem(code)).toBe(tokenFor(secret))
    expect(sessions.redeem(code)).toBeUndefined()
    expect(sessions.redeem('nope')).toBeUndefined()
  })

  it('stops taking a code after 60 seconds', () => {
    let now = 1000
    const sessions = createSessions(secret, () => now)
    const [early, late] = [sessions.issueCode(), sessions.issueCode()]
    now += 59_999
    expect(sessions.redeem(early)).toBe(tokenFor(secret))
    now += 1
    expect(sessions.redeem(late)).toBeUndefined()
  })
})

describe('the session, on the wire', () => {
  const secret = Buffer.alloc(32, 7)
  const session = { 'x-polyglots-session': tokenFor(secret) }
  let server: ServeHandle | undefined

  async function start(routes: Route[], opts: Partial<ServeOptions> = {}): Promise<number> {
    server = await startServe({
      port: 0,
      routes,
      services: {},
      sessions: createSessions(secret),
      assets: { index: Buffer.from('page'), get: () => undefined },
      ...opts,
    })
    return server.port
  }

  afterEach(async () => {
    await server?.close()
    server = undefined
  })

  it('answers 401 to a route that is not open, for every token but the right one', async () => {
    const handler = vi.fn(() => 'in')
    const port = await start([
      { method: 'GET', path: '/api/x', handler },
      { method: 'POST', path: '/api/x', handler },
    ])
    const other = tokenFor(Buffer.alloc(32, 8))
    for (const headers of [{}, { 'x-polyglots-session': '' }, { 'x-polyglots-session': other }, { cookie: `x-polyglots-session=${tokenFor(secret)}` }]) {
      expect((await send(port, '/api/x', { headers: headers as Record<string, string> })).status).toBe(401)
      expect((await post(port, '/api/x', {}, headers as Record<string, string>)).status).toBe(401)
    }
    expect((await send(port, `/api/x?x-polyglots-session=${tokenFor(secret)}`)).status).toBe(401)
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
    expect(await headOnly(port, '/api/x', { ...own(port), 'content-type': 'multipart/form-data; boundary=x' })).toContain(' 401 ')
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
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { token: tokenFor(secret) }])
    for (const body of [{ code }, { code: 'nope' }, { code: 1 }, {}, null, 'x']) {
      expect((await post(port, '/api/session', body)).status).toBe(401)
    }
  })

  it('gives a code only to someone who has the token already', async () => {
    const port = await start([])
    expect((await post(port, '/api/session/code', {})).status).toBe(401)
    const { code } = JSON.parse((await post(port, '/api/session/code', {}, session)).body) as { code: string }
    expect(JSON.parse((await post(port, '/api/session', { code })).body)).toEqual({ token: tokenFor(secret) })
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
})
