import { chmodSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname } from 'node:path'
import { serveFile } from '../paths.js'
import { BUILD, VERSION } from '../version.js'
import { checkRequest, mediaType } from './fences.js'
import { textForPage } from './page-text.js'
import { ApiError, createRouter, isApiPath, type Route } from './router.js'
import type { Services } from './services.js'
import { PROOF_HEADER, SESSION_HEADER, sessionRoutes, type OpenSignIn, type Sessions } from './session.js'

// The web interface's HTTP server, on 127.0.0.1 only. It serves the page and
// a JSON API that can start agents and write files, so every request passes
// the same checks in the same order, whatever route it is for: the fences
// (src/serve/fences.ts), then who asks (src/serve/session.ts), then the
// body, then the handler. A request refused on the way is refused with its
// body unread. What is not under /api/ is a file of the build and nothing
// else: it needs no session, because it holds nothing of the person's.
//
// No CORS header is ever sent, so a preflight always fails.

// Fixed, because the browser keeps an installed web app and its storage by
// origin, and the origin includes the port. It follows the statistics page's
// port, whose comment in src/stats/server.ts says why that range.
export const SERVE_PORT = 29118

/** How long the server stays with no page open, no run going and nothing else under way. */
export const SERVE_IDLE_MS = 30 * 60 * 1000

// Every JSON request is a form's worth of values. The limit is there so a
// broken page cannot make the server buffer without end.
const JSON_LIMIT = 1024 * 1024

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  // The one-time code arrives in the address, and a referrer would carry it
  // to any link.
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  // Says who answers at the port, so a second polyglots can tell its own
  // server from some other program there. It names nothing secret.
  'x-polyglots': 'serve',
}

// Who may show a document in a frame is all that differs between the two kinds.
const documentPolicy = (framedBy: "'none'" | "'self'"): string =>
  `default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'self'; frame-ancestors ${framedBy}; base-uri 'none'; form-action 'none'`

// Documents that the page shows in a frame: /embed/<name>/ is the file
// embed/<name>/index.html of the build, with its script and styles beside it.
// A frame's own request cannot carry the session's header, and a ticket in its
// address would be a credential in an address. So anybody may have the
// document, and it holds no data: its script takes the token from the storage
// of this origin, which it shares with the page, and asks /api/ with it.
const EMBED = '/embed/'

/** The page's files, held in memory so a rebuild under a running server cannot serve half a file. */
export interface WebAssets {
  // By the path it is served at, like '/app.js'.
  get(path: string): { body: Buffer; type: string } | undefined
  index: Buffer
}

export interface ServeOptions {
  // Tests pass 0, for any free port.
  port?: number
  routes: Route[]
  services: Services
  assets: WebAssets
  sessions: Sessions
  // false: never stop for being idle.
  idleMs?: number | false
  version?: string
  /** When it was built, by which `polyglots serve` tells two builds of one version apart. */
  built?: number
  // Whether the person has it start with the computer. While they have, it
  // does not stop for being idle, or it would be gone when they need it. Asked
  // each time, as they can change that while it runs.
  staysUp?: () => boolean
  // How many runs are going. While there are any the server does not stop
  // for being idle, and health reports the number. One that throws is
  // reported and counts as a run: not knowing is no reason to stop.
  runningJobs?: () => number
  // Opens the person's browser at this address, which signs the page in. The
  // address holds a one-time code. Omitted, a page with no session can only
  // say how to open polyglots.
  openSignIn?: OpenSignIn
  // Errors after start: a handler that failed, or the HTTP server itself.
  // Omitted, they are dropped (the request already got a 500).
  onError?: (err: Error) => void
}

export interface ServeHandle {
  // http://127.0.0.1:PORT/
  url: string
  port: number
  // Resolves when the idle time passes, when a handler calls stopServer(), or
  // when close() is called. The caller closes the server then; done itself
  // stops nothing.
  done: Promise<void>
  // Idempotent. Drops open connections, so a browser's keep-alive socket or
  // an event stream cannot hold a quit open.
  close(): Promise<void>
}

interface ServerRecord {
  port: number
  pid: number
  version: string
}

// Best effort: the record is how `doctor` finds a server on another port, and
// the server works without it.
function writeRecord(record: ServerRecord): void {
  const file = serveFile()
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(record), { mode: 0o600 })
    chmodSync(file, 0o600)
  } catch {
    // ignored: see above
  }
}

// Only this server's own record: one started since on another port has
// written its own over it.
function removeRecord(record: ServerRecord): void {
  const file = serveFile()
  try {
    const now = JSON.parse(readFileSync(file, 'utf8')) as Partial<ServerRecord>
    if (now.port === record.port && now.pid === record.pid) unlinkSync(file)
  } catch {
    // ignored: a record left behind is checked before it is trusted
  }
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name]
  return typeof value === 'string' ? value : undefined
}

function send(req: IncomingMessage, res: ServerResponse, status: number, type: string, body: string | Buffer, extra = {}): void {
  // The page has gone; there is nobody to answer.
  if (res.destroyed) return
  // An answer sent with the body unread closes the connection, so what is
  // left of the body is not taken for the next request.
  const unread = req.method !== 'GET' && !req.complete ? { connection: 'close' } : {}
  res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body), ...unread, ...extra })
  res.end(body)
}

// null for a handler with nothing to say, so that every answer parses.
function sendJson(req: IncomingMessage, res: ServerResponse, status: number, value: unknown, extra = {}): void {
  send(req, res, status, 'application/json; charset=utf-8', JSON.stringify(value ?? null), extra)
}

// goAhead is called once the body is wanted, for a caller that waits to hear so.
function readJson(req: IncomingMessage, goAhead: () => void): Promise<unknown> {
  const tooLarge = () => new ApiError(413, 'The request is larger than the page ever sends.')
  if (Number(req.headers['content-length'] ?? 0) > JSON_LIMIT) return Promise.reject(tooLarge())
  goAhead()
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const onData = (chunk: Buffer): void => {
      size += chunk.length
      if (size > JSON_LIMIT) {
        req.off('data', onData)
        // Drained and dropped so the refusal can be sent; the connection
        // closes after it.
        req.resume()
        reject(tooLarge())
        return
      }
      chunks.push(chunk)
    }
    req.on('data', onData)
    req.on('end', () => {
      if (size === 0) {
        resolve(undefined)
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new ApiError(400, 'The request body is not JSON.'))
      }
    })
    // The page went away in the middle of its own request. Nobody reads this
    // answer, and it is not an error to report.
    req.on('error', () => reject(new ApiError(400, 'The request ended early.')))
  })
}

/** Starts the server. Rejects with EADDRINUSE when the port is taken: what to do then is the command's to decide. */
export async function startServe(opts: ServeOptions): Promise<ServeHandle> {
  const { services, assets, sessions } = opts
  const version = opts.version ?? VERSION
  const built = opts.built ?? BUILD.built
  const idleMs = opts.idleMs ?? SERVE_IDLE_MS
  const report = (err: unknown) => opts.onError?.(err instanceof Error ? err : new Error(String(err)))
  // Asked in a timer and by anybody who asks for health, so a count that
  // keeps failing is reported once and not each time.
  let countFailed = false
  const runningJobs = (): number => {
    try {
      const runs = opts.runningJobs?.() ?? 0
      countFailed = false
      return runs
    } catch (err) {
      if (!countFailed) report(err)
      countFailed = true
      return 1
    }
  }
  let port = 0

  // On the monotonic clock: a corrected wall clock is not idle time.
  let quietSince = performance.now()
  const touch = (): void => {
    quietSince = performance.now()
  }

  const findRoute = createRouter([
    {
      method: 'GET',
      path: '/api/health',
      open: true,
      // built: two builds of one version are told apart by it, before either has
      // proved anything (src/commands/serve.ts).
      handler: () => ({ polyglots: true, version, ...(built === undefined ? {} : { built }), pid: process.pid, runs: runningJobs() }),
    },
    ...sessionRoutes(sessions, {
      port: () => port,
      onSignIn: touch,
      onError: report,
      ...(opts.openSignIn === undefined ? {} : { openSignIn: opts.openSignIn }),
    }),
    ...opts.routes,
  ])

  let finish!: () => void
  const done = new Promise<void>((resolve) => (finish = resolve))
  const openPages = new Set<ServerResponse>()
  // Looked at in steps rather than with one timer of idleMs, because the job
  // count can only be asked, not waited on: the wait has to begin when the
  // last run ended, and a single timer would not know when that was.
  const idle =
    idleMs === false
      ? undefined
      : setInterval(() => {
          if (openPages.size > 0 || runningJobs() > 0 || services.busy.count() > 0 || opts.staysUp?.()) touch()
          else if (performance.now() - quietSince >= idleMs) finish()
        }, idleMs / 30)
  // The listening server keeps the process alive; the timer must not keep it
  // alive after close.
  idle?.unref()

  function countAsOpenPage(res: ServerResponse): void {
    // Its close event has already passed, and would never take it out again.
    if (res.destroyed) return
    openPages.add(res)
    res.once('close', () => {
      openPages.delete(res)
      touch()
    })
  }

  // The script of a service worker, which is ours whatever its address is.
  //
  // A worker stays in the browser when the program that gave it is gone. While
  // no server runs, another user of this computer can hold the port, and a
  // page of theirs can register one. It then answers every load in the place
  // of this server, for good: our page never loads, so it never puts its own
  // worker there, and each new token passes through theirs.
  //
  // The browser itself is what gets past it. After a load it asks the address
  // that the worker came from whether there is another, and this request goes
  // by no worker. Answered with the page, as any unknown address is, it counts
  // as failed and the old one stays. Answered with ours, ours takes its place,
  // and clears what the other kept (web/installed/worker.ts).
  //
  // The header is what a browser marks this request with, and no other. It
  // proves nothing, and needs not: the script is the same for everybody. So
  // the session is not asked for, under /api/ neither, where the other can
  // have put its script; the fences are. Service-Worker-Allowed is there since
  // a script in a folder may otherwise not go on for the whole origin, and
  // would be refused in the place of one that was let.
  //
  // What stays open: the first load is still theirs, with what is stored then.
  function serveWorker(req: IncomingMessage, res: ServerResponse): boolean {
    const worker = req.method === 'GET' && header(req, 'service-worker') === 'script' ? assets.get('/sw.js') : undefined
    if (worker === undefined) return false
    send(req, res, 200, worker.type, worker.body, { 'cache-control': 'no-cache', 'service-worker-allowed': '/' })
    return true
  }

  function servePage(req: IncomingMessage, res: ServerResponse, path: string): void {
    if (req.method !== 'GET') {
      sendJson(req, res, 405, { message: 'Method not allowed.' }, { allow: 'GET' })
      return
    }
    const embedded = path.startsWith(EMBED)
    const file = assets.get(embedded && path.endsWith('/') ? `${path}index.html` : path)
    // Not the page: it would be a page within the page.
    if (embedded && file === undefined) throw new ApiError(404, 'Not found.')
    // Any other path that is not a file is a place in the page, which routes
    // by path itself, so a reload of /review/12 has to answer the page.
    const { body, type } = file ?? { body: assets.index, type: 'text/html; charset=utf-8' }
    send(req, res, 200, type, body, {
      // Asked for again each time. The names do not change with a build, so a
      // browser left to itself would keep an old page after an update.
      'cache-control': 'no-cache',
      ...(type.startsWith('text/html') ? { 'content-security-policy': documentPolicy(embedded ? "'self'" : "'none'") } : {}),
    })
  }

  // letIn is called once the caller has shown who they are; goAhead once the
  // body is wanted.
  async function serveApi(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    query: string,
    letIn: () => void,
    goAhead: () => void,
  ): Promise<void> {
    const match = findRoute(req.method ?? '', path)
    // Everything needs the session but a route that says otherwise, a path
    // that does not exist included: what there is here is not for a stranger.
    const route = match !== undefined && 'route' in match ? match.route : undefined
    // Asked in this order, so a route marked both ways is the closed one.
    if (route?.local || !route?.open) {
      const allowed = route?.local ? sessions.validProof(header(req, PROOF_HEADER)) : sessions.valid(header(req, SESSION_HEADER))
      if (!allowed) throw new ApiError(401, 'Open polyglots from its shortcut, or run `polyglots serve --open`.')
      // The person is here, though no event stream may be open yet. Nobody
      // else counts, or any program that asks the port would keep the server
      // going.
      touch()
      letIn()
    }
    if (match === undefined) throw new ApiError(404, 'Not found.')
    if ('allow' in match) {
      sendJson(req, res, 405, { message: 'Method not allowed.' }, { allow: match.allow.join(', ') })
      return
    }
    let body: unknown
    if (req.method !== 'GET' && mediaType(req) === 'application/json') body = await readJson(req, goAhead)
    else goAhead()
    const value = await match.route.handler({
      params: match.params,
      query: new URLSearchParams(query),
      body,
      req,
      res,
      services,
      countAsOpenPage: () => countAsOpenPage(res),
      runningJobs,
      stopServer: () => {
        if (res.closed) finish()
        else res.once('close', finish)
      },
    })
    if (!res.headersSent) sendJson(req, res, 200, value)
  }

  async function handle(req: IncomingMessage, res: ServerResponse, goAhead: () => void): Promise<void> {
    let known = false
    // Split by hand and not with URL, which reads //name/api/x as a host and
    // resolves dots: the path that is checked is the path that was sent.
    const [path = '', query = ''] = (req.url ?? '/').split(/\?(.*)/s)
    const api = isApiPath(path)
    // Set before anything can answer, so a refusal and a handler that writes
    // its own head carry them too.
    for (const [name, value] of Object.entries(BASE_HEADERS)) res.setHeader(name, value)
    if (api) res.setHeader('cache-control', 'no-store')
    try {
      const refused = checkRequest(req, port)
      if (refused) throw new ApiError(refused.status, refused.message)
      if (serveWorker(req, res)) return
      if (api) await serveApi(req, res, path, query, () => (known = true), goAhead)
      else servePage(req, res, path)
    } catch (err) {
      if (!(err instanceof ApiError)) report(err)
      if (res.headersSent) {
        // Half an answer: cut it off, so the page sees a failure rather than
        // a stream that never ends.
        res.destroy()
        return
      }
      if (err instanceof ApiError) {
        sendJson(req, res, err.status, { message: err.message })
        return
      }
      // The person's own machine, their own files: the error's words are more
      // use on the page than a bare 500. But they can name a path in the home
      // folder, so a caller who may be somebody else does not get them.
      const message = err instanceof Error ? err.message : String(err)
      sendJson(req, res, 500, { message: known ? textForPage()(message) : 'Something went wrong in polyglots.' })
    }
  }

  const server = createServer((req, res) => {
    handle(req, res, () => {}).catch(report)
  })
  // A client that asks before it sends a body. Without a listener node tells
  // it to go on by itself, before any check here has run.
  server.on('checkContinue', (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res, () => res.writeContinue()).catch(report)
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(opts.port ?? SERVE_PORT, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
  } catch (err) {
    clearInterval(idle)
    throw err
  }
  server.on('error', report)
  const address = server.address()
  port = typeof address === 'object' && address !== null ? address.port : 0

  const record: ServerRecord = { port, pid: process.pid, version }
  writeRecord(record)

  let closing: Promise<void> | undefined
  return {
    url: `http://127.0.0.1:${port}/`,
    port,
    done,
    close() {
      closing ??= new Promise<void>((resolve) => {
        clearInterval(idle)
        removeRecord(record)
        server.close(() => {
          finish()
          resolve()
        })
        server.closeAllConnections()
      })
      return closing
    },
  }
}
