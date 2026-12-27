import { request } from 'node:http'

// One request from a polyglots command to a server on this computer.
//
// Not fetch, which goes by HTTP_PROXY when NODE_USE_ENV_PROXY is set: the
// request would reach the server through a proxy, which could read the answer
// and, on another machine, would look for the port there. node's own client
// goes by it too, but only through the shared agent, so each request here has
// one of its own.
//
// The limit is not optional, because whatever listens on the port may not be
// polyglots, and this is how a command finds that out.

const TIMEOUT_MS = 10_000

export interface LocalRequest {
  method?: string
  headers?: Record<string, string>
  body?: string
  // The most bytes of the answer that are read.
  limit: number
  timeoutMs?: number
}

export interface LocalAnswer {
  status: number
  body: string
}

/** The server sent more than the limit. */
export class AnswerTooLargeError extends Error {}

// What a server that closes does to the connections it has.
const DROPPED = new Set(['ECONNRESET', 'ECONNABORTED', 'EPIPE'])

export const isRefused = (err: unknown): boolean => (err as NodeJS.ErrnoException | undefined)?.code === 'ECONNREFUSED'
export const isDropped = (err: unknown): boolean => DROPPED.has((err as NodeJS.ErrnoException | undefined)?.code ?? '')

/** Follows no redirect. Rejects with node's own error when nothing answers, or not in time. */
export function localRequest(port: number, path: string, opts: LocalRequest): Promise<LocalAnswer> {
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS
  const timeout = AbortSignal.timeout(timeoutMs)
  return new Promise((resolve, reject) => {
    // node says only that the request was aborted.
    const fail = (err: Error): void =>
      reject(timeout.aborted ? new Error(`no full answer on port ${port} in ${timeoutMs / 1000} seconds`) : err)
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: opts.method ?? 'GET',
        headers: opts.headers ?? {},
        agent: false,
        // For the whole exchange and not for a silence, which a program that
        // sends a byte now and then would never reach.
        signal: timeout,
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > opts.limit) {
            reject(new AnswerTooLargeError(`The answer on port ${port} is too long.`))
            req.destroy()
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }))
        res.on('error', fail)
      },
    )
    req.on('error', fail)
    req.end(opts.body)
  })
}
