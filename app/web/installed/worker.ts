// What the browser keeps of polyglots for the time when no server runs: one
// page, which says so. An installed window opens on a dead address then, and
// the browser's own page for that speaks of a refused connection.
//
// That page and its two files are all that is ever kept. Every other page is
// the server's, asked for each time, so that a newer version is there with the
// next load whatever worker is still installed. And what the page asks of the
// API passes by here untouched: a request carries the session's token in a
// header, and this file must have no line that reads or keeps one.

export const OFFLINE_PAGE = '/offline.html'
export const OFFLINE_FILES: readonly string[] = [OFFLINE_PAGE, ...['js', 'css'].map((kind) => `/offline.${kind}`)]

const PREFIX = 'polyglots-offline-'

// TypeScript has these in a library of its own, which cannot be beside that of
// a page in one program. So here is the part that is used.
interface Waiting {
  waitUntil(work: Promise<unknown>): void
}
interface Asking {
  request: Pick<Request, 'url' | 'method' | 'mode'>
  respondWith(answer: Promise<Response>): void
}
export interface WorkerScope {
  addEventListener(type: 'install' | 'activate', listener: (event: Waiting) => void): void
  addEventListener(type: 'fetch', listener: (event: Asking) => void): void
  skipWaiting(): Promise<void>
  clients: { claim(): Promise<void> }
  caches: CacheStorage
  fetch(request: Request): Promise<Response>
}

/** version: another one for another content of those files, which are then fetched anew. */
export function serveWhenGone(worker: WorkerScope, version: string): void {
  const name = PREFIX + version
  const kept = async (path: string): Promise<Response | undefined> => (await worker.caches.open(name)).match(path)

  async function keep(): Promise<void> {
    const cache = await worker.caches.open(name)
    // Past the browser's own cache. All of them or none, and with none this
    // worker is not installed and the one before stays.
    await cache.addAll(OFFLINE_FILES.map((path) => new Request(path, { cache: 'reload' })))
    // Not when every window is closed, which an installed one may never be.
    // Nothing of a page depends on which worker is there.
    await worker.skipWaiting()
  }

  async function takeOver(): Promise<void> {
    const old = (await worker.caches.keys()).filter((one) => one.startsWith(PREFIX) && one !== name)
    await Promise.all(old.map((one) => worker.caches.delete(one)))
    await worker.clients.claim()
  }

  worker.addEventListener('install', (event) => event.waitUntil(keep()))
  worker.addEventListener('activate', (event) => event.waitUntil(takeOver()))
  worker.addEventListener('fetch', (event) => {
    const { request } = event
    if (request.method !== 'GET') return
    const path = new URL(request.url).pathname
    if (request.mode === 'navigate') {
      // A frame has a page around it that says what is wrong, and an address
      // of the API is no page.
      if (/^\/(embed|api)\//.test(path)) return
      event.respondWith(
        worker.fetch(request as Request).catch(async (gone: unknown) => {
          const page = await kept(OFFLINE_PAGE)
          if (page === undefined) throw gone
          return page
        }),
      )
    } else if (OFFLINE_FILES.includes(path)) {
      // The kept ones first, as they belong to the kept page.
      event.respondWith(kept(path).then((file) => file ?? worker.fetch(request as Request)))
    }
  })
}
