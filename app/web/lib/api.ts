import type { Refusal } from '../../src/serve/api-types.js'
import { session as pageSession, type Session } from './session.js'
import { strings } from './strings.js'

// The one way the page asks the server for anything but the event stream.
// The type of an answer is the caller's to name, from src/serve/api-types.ts,
// which has the route beside each type:
//
//   const info = await api.get<SystemInfo>('/api/system/info')
//
// Every failure is an ApiError whose message can be shown as it is.

/** status is 0 when nothing answered. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export interface AskOptions {
  /** What goes after the question mark. Undefined values are left out. */
  query?: Record<string, string | number | undefined>
  /** Ends the request, which then fails with an AbortError and not an ApiError: nobody waits for it. */
  signal?: AbortSignal
}

export interface Api {
  get<T>(path: string, options?: AskOptions): Promise<T>
  post<T>(path: string, body?: unknown, options?: AskOptions): Promise<T>
  put<T>(path: string, body?: unknown, options?: AskOptions): Promise<T>
  delete<T>(path: string, options?: AskOptions): Promise<T>
  /** Sends the bytes of a file. */
  upload<T>(path: string, file: Blob, options?: AskOptions): Promise<T>
  /** The bytes of a file. A link cannot fetch one: it would come without the token. */
  blob(path: string, options?: AskOptions): Promise<Blob>
}

/** What a request needs of the session. A document in a frame has no more of it. */
export type TokenHolder = Pick<Session, 'state' | 'refused'>

export const SESSION_HEADER = 'x-polyglots-session'

/** The address of a route with its query. */
export function withQuery(path: string, query: AskOptions['query'] = {}): string {
  const given = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) if (value !== undefined) given.set(name, String(value))
  // Not by its size, which the Safari of macOS 13 does not know.
  const text = given.toString()
  return text === '' ? path : `${path}?${text}`
}

/** What a refusal says, in the server's words when it has any. */
export async function refusalOf(answer: Response): Promise<ApiError> {
  const body = (await answer.json().catch(() => undefined)) as Partial<Refusal> | null | undefined
  return new ApiError(answer.status, typeof body?.message === 'string' ? body.message : strings.failed(answer.status))
}

/** Sends a request with the session's token. A 401 ends the session; any refusal is thrown. */
export async function send(session: TokenHolder, path: string, init: RequestInit): Promise<Response> {
  const state = session.state()
  const token = state.status === 'signed-in' ? state.token : undefined
  const headers = new Headers(init.headers)
  if (token !== undefined) headers.set(SESSION_HEADER, token)
  let answer: Response
  try {
    answer = await fetch(path, { ...init, headers })
  } catch (err) {
    if (init.signal?.aborted) throw err
    // The browser's own words are "Failed to fetch".
    throw new ApiError(0, strings.noAnswer)
  }
  if (answer.ok) return answer
  const refusal = await refusalOf(answer)
  if (answer.status === 401 && token !== undefined) session.refused(token)
  throw refusal
}

export function createApi(session: TokenHolder): Api {
  const ask = (method: string, path: string, { query, signal }: AskOptions = {}, body?: BodyInit, type?: string): Promise<Response> =>
    send(session, withQuery(path, query), {
      method,
      ...(signal === undefined ? {} : { signal }),
      ...(body === undefined ? {} : { body }),
      ...(type === undefined ? {} : { headers: { 'content-type': type } }),
    })
  const parsed = async <T>(asked: Promise<Response>): Promise<T> => {
    const answer = await asked
    // Done, and nothing to say about it: there is no body to read.
    if (answer.status === 204) return undefined as T
    return (await answer.json().catch((err: unknown) => {
      if (err instanceof DOMException && err.name === 'AbortError') throw err
      // A path the server does not know as part of the API answers the page.
      throw new ApiError(answer.status, strings.unreadable)
    })) as T
  }
  // The type is there with an empty body too: the server refuses a write
  // without it, which is what keeps other web sites' forms out.
  const write = <T>(method: string, path: string, body: unknown, options?: AskOptions): Promise<T> =>
    parsed(ask(method, path, options, body === undefined ? undefined : JSON.stringify(body), 'application/json'))

  return {
    get: (path, options) => parsed(ask('GET', path, options)),
    post: (path, body, options) => write('POST', path, body, options),
    put: (path, body, options) => write('PUT', path, body, options),
    delete: (path, options) => write('DELETE', path, undefined, options),
    upload: (path, file, options) => parsed(ask('POST', path, options, file, 'application/octet-stream')),
    blob: async (path, options) => (await ask('GET', path, options)).blob(),
  }
}

export const api = createApi(pageSession)
