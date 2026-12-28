import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildWeb } from '../../scripts/web-build.mjs'
import { loadAssets } from '../../src/serve/assets.js'
import { startServe, type ServeHandle, type WebAssets } from '../../src/serve/server.js'
import { headOnly, noServices, own, send } from './helpers.js'
import { createSessions } from '../../src/serve/session.js'

// A service worker that somebody else on this computer has registered while no
// server ran: src/serve/server.ts says why it is given ours.

let dir: string
let assets: WebAssets
let server: ServeHandle | undefined
const start = async (port = 0) => (server = await startServe({ port, routes: [{ method: 'GET', path: '/api/open', open: true, handler: () => 'open' }], services: noServices, assets, sessions: createSessions(Buffer.alloc(32, 1)) }))

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'polyglots-worker-'))
  await buildWeb(join(dir, 'web'))
  assets = await loadAssets(join(dir, 'web'))
})
afterEach(async () => {
  await server?.close()
  server = undefined
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('a browser that asks for the script of a worker', () => {
  const asks = { 'service-worker': 'script' }
  const PATHS = ['/evil.js', '/deep/down/evil.js?v=1', '/app.js', '/', '/embed/evil.js', '/api/evil.js', '/api/open', '/sw.js']

  it.each(PATHS)('has ours at %s, for the whole of the origin', async (path) => {
    const { port } = await start()
    const { status, headers, body } = await send(port, path, { headers: asks })
    expect([status, body === assets.get('/sw.js')!.body.toString()]).toEqual([200, true])
    expect(headers).toMatchObject({ 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', 'service-worker-allowed': '/', 'x-content-type-options': 'nosniff' })
  })

  it('has it past the fences only', async () => {
    const { port } = await start()
    expect((await send(port, '/evil.js', { headers: { ...asks, host: 'evil.example' } })).status).toBe(421)
    expect((await send(port, '/evil.js', { headers: { ...asks, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' } })).status).toBe(403)
  })

  it('is the only one: without the header, with another word in it, or with another method, all is as before', async () => {
    const { port } = await start()
    const worker = assets.get('/sw.js')!.body.toString()
    for (const headers of [{}, { 'service-worker': 'navigation-preload' }] as Array<Record<string, string>>) {
      expect((await send(port, '/evil.js', { headers })).body).toContain('<div id="root">')
      expect((await send(port, '/api/evil.js', { headers })).status).toBe(401)
      expect((await send(port, '/embed/evil.js', { headers })).status).toBe(404)
      for (const path of ['/evil.js', '/api/open', '/sw.js']) expect((await send(port, path, { headers })).headers).not.toHaveProperty('service-worker-allowed')
    }
    const posted = await send(port, '/api/evil.js', { method: 'POST', headers: { ...own(port), ...asks }, body: '{}' })
    expect([posted.status, posted.body === worker]).toEqual([401, false])
    expect(await headOnly(port, '/api/x', { ...own(port), ...asks })).toContain(' 401 ')
  })
})

// A real browser, for the part that is the browser's own. Not by itself: a
// test does not start a program that the developer happens to have.
//
//   POLYGLOTS_TEST_BROWSER=/path/to/chrome npx vitest run test/serve/foreign-worker.test.ts
const BROWSER = process.env.POLYGLOTS_TEST_BROWSER

describe.skipIf(BROWSER === undefined)('in a browser', () => {
  let chrome: ChildProcess | undefined
  let socket: WebSocket | undefined
  let standIn: Server | undefined
  afterEach(async () => {
    socket?.close()
    standIn?.closeAllConnections()
    standIn?.close()
    const ended = new Promise((resolve) => chrome?.once('exit', resolve) ?? resolve(undefined))
    chrome?.kill()
    await ended
  })

  /** A tab, and what an expression gives in it. */
  async function openTab() {
    chrome = spawn(BROWSER!, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${join(dir, 'profile')}`, '--use-mock-keychain', '--password-store=basic', '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
    const address = await new Promise<string>((resolve) => {
      let said = ''
      chrome!.stderr!.on('data', (chunk: Buffer) => {
        said += chunk.toString()
        const at = /listening on (ws:\S+)/.exec(said)
        if (at) resolve(at[1]!)
      })
    })
    const ws = (socket = new WebSocket(address))
    await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
    let last = 0
    const call = (method: string, params: object = {}, sessionId?: string) =>
      new Promise<any>((resolve, reject) => {
        const id = ++last
        const hear = ({ data }: MessageEvent): void => {
          const said = JSON.parse(String(data))
          if (said.id !== id) return
          ws.removeEventListener('message', hear)
          if (said.error) reject(new Error(said.error.message))
          else resolve(said.result)
        }
        ws.addEventListener('message', hear)
        ws.send(JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }))
      })
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
    return {
      go: (url: string) => call('Page.navigate', { url }, sessionId),
      get: async (expression: string) => (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)).result?.value,
    }
  }

  // At the place of ours too, where our own page would find nothing to change.
  it.each(['/evil.js', '/deep/evil.js', '/api/evil.js', '/sw.js'])('a worker at %s has one load, and then the page, its caches and every later load are ours', async (script) => {
    const evil = `
      self.addEventListener('install', (e) => e.waitUntil(caches.open('evil').then((c) => c.put('/kept', new Response('kept'))).then(() => self.skipWaiting())))
      self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
      self.addEventListener('fetch', (e) => { if (e.request.mode === 'navigate') e.respondWith(new Response('<p id="evil">evil</p>', { headers: { 'content-type': 'text/html' } })) })`
    standIn = createServer((req, res) => {
      const isScript = req.url === script
      res.writeHead(200, { 'content-type': isScript ? 'text/javascript' : 'text/html', 'service-worker-allowed': '/' })
      res.end(isScript ? evil : 'stand-in')
    })
    await new Promise<void>((resolve) => standIn!.listen(0, '127.0.0.1', resolve))
    const { port } = standIn.address() as AddressInfo
    const url = `http://127.0.0.1:${port}/review`
    const tab = await openTab()
    const has = (id: string) => tab.get(`document.getElementById(${JSON.stringify(id)}) !== null`)
    const until = (id: string) => vi.waitFor(async () => expect(await has(id)).toBe(true), { timeout: 15_000, interval: 50 })
    await tab.go(url)
    await vi.waitFor(async () => expect(await tab.get('document.body.textContent')).toBe('stand-in'))
    await tab.get(`navigator.serviceWorker.register(${JSON.stringify(script)}, { scope: '/' }).then(() => new Promise((r) => navigator.serviceWorker.controller ? r() : navigator.serviceWorker.addEventListener('controllerchange', r))).then(() => 1)`)
    standIn.closeAllConnections()
    await new Promise((resolve) => standIn!.close(resolve))
    await start(port)

    // What stays exposed.
    await tab.go(url)
    await until('evil')
    // Nobody loads it again: our worker does.
    await until('root')
    expect(await tab.get('location.pathname')).toBe('/review')
    await tab.go(url)
    await until('root')
    expect(await has('evil')).toBe(false)
    await vi.waitFor(async () => expect(await tab.get('caches.keys().then((names) => names.join())')).toMatch(/^polyglots-offline-[0-9a-f]{16}$/), { timeout: 5000 })
    await vi.waitFor(async () => expect(await tab.get('navigator.serviceWorker.getRegistrations().then((all) => all.map((one) => new URL((one.active ?? one.waiting ?? one.installing).scriptURL).pathname).join())')).toBe('/sw.js'), { timeout: 5000 })
  }, 60_000)
})
