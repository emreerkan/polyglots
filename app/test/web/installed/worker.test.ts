// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OFFLINE_FILES, serveWhenGone, type WorkerScope } from '../../../web/installed/worker.js'

// The service worker, over a browser that is made of maps. That a real one
// takes it is not seen here.

const ORIGIN = 'http://127.0.0.1:29118'
type Listener = (event: any) => void

let listeners: Record<string, Listener>
let caches: Map<string, Map<string, string>>
/** What the server has. Undefined: it does not run. */
let server: ((path: string) => Response) | undefined
let asked: string[]
let did: string[]
/** The windows that are open, by their addresses. */
let windows: string[]

const pathOf = (request: Request | string) => new URL(typeof request === 'string' ? request : request.url, ORIGIN).pathname

function start(version = 'one', { at = '/sw.js', before = undefined as object | undefined } = {}): void {
  listeners = {}
  serveWhenGone({
    addEventListener: (type: string, listener: Listener) => void (listeners[type] = listener),
    skipWaiting: async () => void did.push('skipWaiting'),
    clients: {
      claim: async () => void did.push('claim'),
      // A page loads only once its worker is ready, which it is not before all
      // of this is over: who waits for the load waits for ever.
      matchAll: async () => windows.map((url) => ({ url, navigate: (to: string) => (did.push(`load ${to}`), new Promise(() => {})) })),
    },
    registration: { active: before ?? null },
    location: { origin: ORIGIN, pathname: at },
    caches: {
      open: async (name: string) => {
        if (!caches.has(name)) caches.set(name, new Map())
        const files = caches.get(name)!
        return {
          addAll: async (requests: Request[]) => {
            for (const request of requests) {
              expect(request.cache).toBe('reload')
              const answer = await fetchIt(request)
              if (!answer.ok) throw new TypeError('not ok')
              files.set(pathOf(request), await answer.text())
            }
          },
          match: async (path: string) => (files.has(pathOf(path)) ? new Response(files.get(pathOf(path))) : undefined),
        }
      },
      keys: async () => [...caches.keys()],
      delete: async (name: string) => caches.delete(name),
    },
    fetch: fetchIt,
  } as unknown as WorkerScope, version)
}

async function fetchIt(request: Request | string): Promise<Response> {
  asked.push(pathOf(request))
  if (server === undefined) throw new TypeError('Failed to fetch')
  return server(pathOf(request))
}

async function happens(type: 'install' | 'activate'): Promise<void> {
  const waits: Promise<unknown>[] = []
  listeners[type]!({ waitUntil: (work: Promise<unknown>) => waits.push(work) })
  await Promise.all(waits)
}

/** What the worker answers, or undefined when it leaves the request to the browser. */
async function ask(path: string, { mode = 'cors', method = 'GET', headers = {} }: { mode?: string; method?: string; headers?: Record<string, string> } = {}): Promise<string | undefined> {
  let answer: Promise<Response> | undefined
  const request = { url: ORIGIN + path, mode, method, get headers(): Headers { throw new Error(`the worker has read the headers ${JSON.stringify(headers)}`) } }
  listeners.fetch!({ request, respondWith: (given: Promise<Response>) => void (answer = given) })
  return answer === undefined ? undefined : (await answer).text()
}
const open = (path: string) => ask(path, { mode: 'navigate' })
afterEach(() => vi.unstubAllGlobals())
const kept = () => [...caches].flatMap(([name, files]) => [...files.keys()].map((file) => `${name} ${file}`))

beforeEach(async () => {
  // That of happy-dom does not say how it goes by the browser's cache.
  vi.stubGlobal('Request', class { cache; constructor(readonly url: string, init: RequestInit = {}) { this.cache = init.cache } })
  caches = new Map()
  asked = []
  did = []
  windows = [`${ORIGIN}/review/12`]
  server = (path) => new Response(`now ${path}`)
  start()
  await happens('install')
  await happens('activate')
  asked.length = 0
})

describe('the worker', () => {
  it('keeps the page for a server that is gone, and nothing else, whatever is asked', async () => {
    const all = OFFLINE_FILES.map((file) => `polyglots-offline-one ${file}`)
    expect(kept()).toEqual(all)
    for (const path of ['/', '/review/12', '/auth?code=once', '/app.js']) await open(path)
    for (const path of ['/api/settings', '/api/events', '/app.js', '/app.css', '/icons/192.png']) await ask(path)
    expect(kept()).toEqual(all)
  })

  it('gives each page as the server has it now', async () => {
    expect(await open('/')).toBe('now /')
    server = (path) => new Response(`newer ${path}`)
    expect(await open('/review/12')).toBe('newer /review/12')
    // A refusal of the server is its answer.
    server = () => new Response('refused', { status: 421 })
    expect(await open('/')).toBe('refused')
  })

  it('gives the kept page at any place while no server answers, with its script and its styles', async () => {
    server = undefined
    for (const path of ['/', '/review/12', '/auth?code=once']) expect(await open(path)).toBe('now /offline.html')
    expect(await ask('/offline.js')).toBe('now /offline.js')
    expect(await ask('/offline.css')).toBe('now /offline.css')
  })

  // The token is in a header of each of these. ask() throws when it is read.
  it('has no hand in what the page asks, with a server or without', async () => {
    const headers = { 'x-polyglots-session': 'T1' }
    for (const gone of [false, true]) {
      if (gone) server = undefined
      for (const path of ['/api/health', '/api/settings', '/api/events?job=1', '/app.js', '/app.css']) expect([path, await ask(path, { headers })]).toEqual([path, undefined])
      expect(await ask('/api/runs', { method: 'POST', headers })).toBeUndefined()
    }
    expect(asked).toEqual([])
  })

  // It would be a page within the page, and an answer of the API is no page.
  it('leaves a frame and an address of the API to the browser', async () => {
    server = undefined
    expect(await open('/embed/stats/')).toBeUndefined()
    expect(await open('/api/health')).toBeUndefined()
  })

  it('makes way for the next one at once, whose page takes the place of the old', async () => {
    expect(did).toEqual(['skipWaiting', 'claim'])
    server = (path) => new Response(`next ${path}`)
    start('two', { before: {} })
    await happens('install')
    await happens('activate')
    expect([...caches.keys()]).toEqual(['polyglots-offline-two'])
    // The windows are left alone: there can be words in a field.
    expect(did.filter((one) => one.startsWith('load'))).toEqual([])
    server = undefined
    expect(await open('/')).toBe('next /offline.html')
  })

  // The server gives this script to a browser that has the worker of somebody
  // else: src/serve/server.ts.
  it.each([
    ['from another place', { at: '/evil.js' }, []],
    ['that kept something', {}, ['evil']],
    ['at the place of ours, by what it lacks', { before: {} }, []],
  ])('takes the place of a foreign one %s, clears what it kept, and loads the open windows', async (_, how, foreign) => {
    caches = new Map(foreign.map((name) => [name, new Map()]))
    did = []
    start('one', how)
    await happens('install')
    await happens('activate')
    expect([...caches.keys()]).toEqual(['polyglots-offline-one'])
    expect(did).toEqual(['skipWaiting', 'claim', `load ${ORIGIN}/review/12`])
  })

  it('is not installed with half of the page', async () => {
    start('two')
    server = (path) => new Response('', { status: path === '/offline.css' ? 500 : 200 })
    await expect(happens('install')).rejects.toThrow()
  })

  it('fails as the browser would when the kept page is gone', async () => {
    caches.clear()
    server = undefined
    await expect(open('/')).rejects.toThrow('Failed to fetch')
  })
})
