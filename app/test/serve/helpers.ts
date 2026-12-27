import { createServer, request, type RequestListener } from 'node:http'
import { createConnection, type AddressInfo } from 'node:net'
import { createBusy } from '../../src/serve/busy.js'
import type { Services } from '../../src/serve/services.js'

/** For a test whose routes use none. The server itself asks for the one. */
export const noServices = { busy: createBusy() } as Services

export interface Reply {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
}

/** One request with node's own client, which sends Host, Origin and Sec-Fetch headers as given, as fetch would not. */
export function send(
  port: number,
  path: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string | Buffer } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: opts.method ?? 'GET', headers: opts.headers ?? {}, agent: false }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c: string) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
    })
    req.on('error', reject)
    req.end(opts.body)
  })
}

/** The headers the page's own requests carry. */
export const own = (port: number): Record<string, string> => ({
  origin: `http://127.0.0.1:${port}`,
  'content-type': 'application/json',
  'sec-fetch-site': 'same-origin',
})

export const post = (port: number, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
  send(port, path, { method: 'POST', headers: { ...own(port), ...headers }, body: JSON.stringify(body) })

/**
 * Sends the head of a request that promises a body, never sends the body, and
 * gives the first line of the answer. A server that reads before it refuses
 * has nothing to answer with, so this hangs on it.
 */
export function headOnly(port: number, path: string, headers: Record<string, string>, method = 'POST'): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(port, '127.0.0.1')
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error('no answer: the server waited for the body'))
    }, 3000)
    socket.once('error', reject)
    socket.once('data', (chunk) => {
      clearTimeout(timer)
      socket.destroy()
      resolve(chunk.toString('latin1').split('\r\n')[0]!)
    })
    const lines = Object.entries({ host: `127.0.0.1:${port}`, 'content-length': '64', ...headers }).map(([k, v]) => `${k}: ${v}`)
    socket.write(`${method} ${path} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`)
  })
}

export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export interface OtherProgram {
  port: number
  // The path of every request, in order.
  asked: string[]
  close(): Promise<void>
}

/** Some other program on a port of its own, which answers as the listener says. */
export async function otherProgram(listener: RequestListener): Promise<OtherProgram> {
  const asked: string[] = []
  const server = createServer((req, res) => {
    asked.push(req.url ?? '')
    listener(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as AddressInfo).port,
    asked,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
