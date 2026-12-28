import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { buildWeb } from '../../scripts/web-build.mjs'
import { loadAssets } from '../../src/serve/assets.js'
import { send } from './helpers.js'
import { fakeServices, startApi, type Api } from './services.js'

// What a browser fetches to install the page and to have something to show
// without a server. It asks for these by itself, with no session, and the
// policy that they come with is the page's.

let dir: string
let api: Api
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'polyglots-installed-'))
  await buildWeb(dir)
  api = await startApi(fakeServices(), undefined, await loadAssets(dir))
})
afterEach(async () => {
  await api.server.close()
  rmSync(dir, { recursive: true, force: true })
})

it('has each file with its type, asked for again each time, and nothing of the session in it', async () => {
  const types = {
    '/manifest.webmanifest': 'application/manifest+json',
    '/sw.js': 'text/javascript; charset=utf-8',
    '/offline.html': 'text/html; charset=utf-8',
    '/offline.js': 'text/javascript; charset=utf-8',
    '/offline.css': 'text/css; charset=utf-8',
    '/icons/192.png': 'image/png',
  }
  for (const [path, type] of Object.entries(types)) {
    const { status, headers, body } = await send(api.port, path)
    expect([path, status, headers['content-type'], headers['cache-control']]).toEqual([path, 200, type, 'no-cache'])
    // The browser keeps what is under no-cache too, and the worker for good.
    expect(body).not.toContain(api.token)
    // Only a folder can widen what a worker sees, and it is at the root already.
    expect(headers).not.toHaveProperty('service-worker-allowed')
  }
})

it('has the page for a server that is gone under the policy of the page', async () => {
  const policy = async (path: string) => (await send(api.port, path)).headers['content-security-policy']
  expect(await policy('/offline.html')).toBe(await policy('/'))
  expect(await policy('/')).toMatch(/^default-src 'self'; connect-src 'self';/)
})

it('is not given to another site, the worker included', async () => {
  expect((await send(api.port, '/sw.js', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' } })).status).toBe(403)
})
