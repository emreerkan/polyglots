import { vi } from 'vitest'

// A server for the page's clients to talk to: fetch, answered by a function,
// with every request kept.

export interface Asked {
  method: string
  path: string
  headers: Headers
  body: unknown
  signal: AbortSignal | undefined
}

export const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

/** What the server says to a path that it does not have. A fake answers it to every path it does not know, or a screen that is filled later gets an answer of another shape and fails in a test of the shell. */
export const notFound = (): Response => json({ message: 'Not found.' }, 404)

/** Replaces fetch. The answer can be a Response, or a promise of one that a test settles later. */
export function serve(answer: (asked: Asked) => Response | Promise<Response>): Asked[] {
  const asked: Asked[] = []
  vi.stubGlobal('fetch', (path: string, init: RequestInit = {}) => {
    const request = { method: init.method ?? 'GET', path, headers: new Headers(init.headers), body: init.body, signal: init.signal ?? undefined }
    asked.push(request)
    return new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      // In a promise of its own, so an answer that throws is a request that failed.
      Promise.resolve(request).then(answer).then(resolve, reject)
    })
  })
  return asked
}

/** An event stream that a test writes to, as GET /api/events answers it. The request's signal ends it, as it does in a browser. */
export function openStream(signal?: AbortSignal) {
  let out!: ReadableStreamDefaultController<Uint8Array>
  let closed = false
  const bytes = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => void (out = controller),
    cancel: () => void (closed = true),
  })
  signal?.addEventListener('abort', () => {
    if (closed) return
    closed = true
    out.error(new DOMException('aborted', 'AbortError'))
  })
  return {
    response: new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    raw: (text: string) => out.enqueue(bytes.encode(text)),
    bytes: (chunk: Uint8Array) => out.enqueue(chunk),
    send: (message: unknown) => out.enqueue(bytes.encode(`data: ${JSON.stringify(message)}\n\n`)),
    end: () => {
      closed = true
      out.close()
    },
    fail: () => {
      closed = true
      out.error(new TypeError('network error'))
    },
    /** Whether it is over, by either side. */
    closed: () => closed,
  }
}

/** For a page with a frame in it: each has an empty document in the place of its own, which only a server has. Left to itself happy-dom loads none, and says so on the console for each. */
export function keepFramesEmpty(): void {
  const { settings } = (window as unknown as { happyDOM: { settings: { enableIframePageLoading: boolean } } }).happyDOM
  settings.enableIframePageLoading = true
  vi.spyOn(HTMLIFrameElement.prototype, 'src', 'get').mockReturnValue('')
}

/** Another tab of the same browser stores a value: this one hears of it. */
export function otherTabStores(key: string, value: string | null): void {
  if (value === null) localStorage.removeItem(key)
  else localStorage.setItem(key, value)
  window.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: value }))
}
