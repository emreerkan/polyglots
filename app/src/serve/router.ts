import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Services } from './services.js'

export interface RequestContext {
  // Decoded, so a value can hold a slash or "..": it is a name to look up,
  // never a piece of a file path.
  params: Record<string, string>
  query: URLSearchParams
  // The parsed JSON, or undefined when the body was empty or is an upload,
  // which the handler reads from req itself.
  body: unknown
  req: IncomingMessage
  res: ServerResponse
  services: Services
  /**
   * Says that this response is a long-lived stream to a page, so the server
   * does not stop for being idle until it closes. A stream is the only sign
   * that a page is open: reading a result makes no requests.
   */
  countAsOpenPage(): void
  /** How many runs go now. A count that cannot be read is given as one: what asks is about to stop the server. */
  runningJobs(): number
  /**
   * Resolves the server's `done` once this request has its answer, and its
   * owner closes the server then. Not at once, because closing drops every
   * open connection, this one included.
   */
  stopServer(): void
}

/**
 * The value is sent as JSON. Throw an ApiError to refuse. A handler that
 * answers for itself writes the head to res before it returns.
 */
export type Handler = (ctx: RequestContext) => unknown | Promise<unknown>

export interface Route {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  // Like '/api/runs/:id'. The first route that fits is taken.
  path: string
  // Who may call it. Neither: the page, with its session token. open: anybody
  // past the fences. local: another polyglots process of this person, which
  // proves itself instead (src/serve/session.ts); a session does not do.
  open?: true
  local?: true
  handler: Handler
}

/** A refusal with the status and the words the page shows. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export const isApiPath = (path: string): boolean => path.startsWith('/api/')

export type RouteMatch = { route: Route; params: Record<string, string> } | { allow: string[] }

function matchPath(pattern: string[], path: string[]): Record<string, string> | undefined {
  if (pattern.length !== path.length) return undefined
  const params: Record<string, string> = {}
  for (const [i, want] of pattern.entries()) {
    const given = path[i]!
    if (!want.startsWith(':')) {
      if (want !== given) return undefined
      continue
    }
    if (given === '') return undefined
    try {
      params[want.slice(1)] = decodeURIComponent(given)
    } catch {
      return undefined
    }
  }
  return params
}

/**
 * Finds the route for a request: the route, the methods the path does take
 * when this is not one of them, or undefined for no such path.
 */
export function createRouter(routes: Route[]): (method: string, path: string) => RouteMatch | undefined {
  const table = routes.map((route) => {
    // The session check and the no-store header go by the prefix, and any
    // other GET answers the page, so such a route would never be reached.
    if (!isApiPath(route.path)) throw new Error(`The route ${route.path} is not under /api/.`)
    return { route, pattern: route.path.split('/') }
  })
  return (method, path) => {
    const segments = path.split('/')
    const allow: string[] = []
    for (const { route, pattern } of table) {
      const params = matchPath(pattern, segments)
      if (params === undefined) continue
      if (route.method === method) return { route, params }
      allow.push(route.method)
    }
    return allow.length > 0 ? { allow } : undefined
  }
}
