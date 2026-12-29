import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { serveSecretFile } from '../paths.js'
import type { ClaimAnswer, SignInAnswer, SignInRequest, SignInRequests } from './api-types.js'
import { AnswerTooLargeError, localRequest } from './local-request.js'
import type { AskingBrowser } from './open-page.js'
import { ApiError, type Route } from './router.js'

// Who may use the server. The fences keep other web sites out, but another
// user of the same computer can reach the port with any headers they like.
// There are two ways in, one for the page and one for a polyglots command.
//
// The page has a token, made fresh at every start and sent as a header. Not
// as a cookie: a cookie ignores the port, so the browser would hand it to any
// other server on 127.0.0.1. Fresh, because the port is fixed: while no
// server runs, another user can listen on it, and their page is then the same
// origin to the browser and reads whatever ours has stored. It finds a token
// that no server takes any more. The page gets its token for a code in the
// address that opens it, which works once and for a minute.
//
// That address opens in the browser of the window that asks, if that is Chrome
// or Edge, and otherwise in the person's usual one. What is stored there
// reaches no window in another browser. Such a window shows a number, a page that
// is signed in asks the person about that number, and the window is given the
// token if they allow it. It claims the token with an id that it made itself
// and sends to nobody but whoever answers on the port. While that is this
// server, the token cannot go to anybody else.
// Anybody can ask, though, so all that the person is shown of a request was
// made here: the number, and a name out of a fixed few for the browser.
//
// While no server runs, whoever listens on the port is asked by the windows
// that wait, and learns their ids. The next server would take such an id from
// them, with the number that the window still shows. So each start has a name,
// and a window that hears another one drops its id and its number.
//
// That stops a listener who hangs up. One who falls silent is stopped by the
// page, which waits two seconds for the answer to a claim and then takes the
// number away (CLAIM_WAIT_MS in web/lib/session.ts). It stops no more. One who
// keeps the connection that a browser had made to them stays between that
// window and the real server: they repeat the old name, register the id
// themselves, and get the token when the person allows the number. It takes
// another user of the same computer, who had the port while no server ran, and
// the pairing is no protection against that one.
//
// A command has the secret, which it reads from a file in the config folder
// that only this person can read. It never sends it, nor the page's token,
// because it cannot know who listens on the port. So the server proves itself
// first, over a nonce the command made, and only then does the command prove
// itself over a nonce the server made. Each proof is an HMAC that says which
// side it is from, so neither can be sent back as the other, and each server
// nonce is good once.
//
// The command's nonce begins with the port it called, and a server answers
// only for its own. Otherwise a program on the usual port could pass
// everything on to a real server on another, and be handed the answer.

export const SESSION_HEADER = 'x-polyglots-session'
export const PROOF_HEADER = 'x-polyglots-proof'

const SECRET_BYTES = 32
// How long a code and a server nonce are good.
const ONCE_MS = 60_000
// Anybody may ask for a challenge, so what is kept of them has an end. A
// command answers in milliseconds, long before a thousand others.
const MAX_CHALLENGES = 1000
const SIGN_IN_EVERY_MS = 10_000
// A challenge's answer is two short texts. Whoever sends more is somebody else.
const CHALLENGE_LIMIT = 4 * 1024
const ANSWER_LIMIT = 1024 * 1024

// How long a window's request to be signed in is good, allowed or not.
const REQUEST_MS = 120_000
const MAX_REQUESTS = 5
// A window asks each second whether it was allowed, but Chrome lets the
// timers of a page that was hidden for some minutes run only once a minute.
// What the other browsers do is not known here. So a window counts as closed
// after more than a minute, and well before its request ends by itself.
const SILENT_MS = 90_000
// Notices of the requests are at least this far apart. Each makes every open
// page ask for the list anew, and somebody who asks and takes it back without
// end would otherwise keep the pages from ever having an answer.
const NOTICE_EVERY_MS = 100

// The secret in the file, or undefined when there is none to use. A file of
// any other length is one a full disk or an editor damaged, and must not be a
// key: with an empty one, anybody can compute a proof.
function readSecret(file: string): Buffer | undefined {
  try {
    const secret = readFileSync(file)
    return secret.length === SECRET_BYTES ? secret : undefined
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw err
  }
}

function createSecret(file: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, randomBytes(SECRET_BYTES), { mode: 0o600, flag: 'wx' })
    try {
      // A link and not a rename, because it fails when the file is there: of
      // two servers started at once, the second must take the secret of the
      // first and not replace it.
      linkSync(tmp, file)
    } catch {
      // Either another process was first, or the file is damaged, or this
      // disk has no hard links. Only the first leaves a secret to use.
      if (readSecret(file) === undefined) renameSync(tmp, file)
    }
  } finally {
    rmSync(tmp, { force: true })
  }
}

// Windows has no such bits, and keeps the file to its owner through the
// profile folder's own rights.
export const openToOthers = (file: string): boolean =>
  process.platform !== 'win32' && ((statSync(file, { throwIfNoEntry: false })?.mode ?? 0) & 0o077) !== 0

/** The secret that polyglots commands prove themselves with, created on first use and readable by its owner only. */
export function loadSecret(file: string = serveSecretFile()): Buffer {
  // A restore or a copy can widen the mode. Narrowing it again would keep a
  // secret that somebody may have read by then, so it is replaced. A server
  // that runs keeps the old one, and no command can reach it until it is
  // started again; that is the price of not trusting it.
  if (openToOthers(file)) rmSync(file, { force: true })
  if (readSecret(file) === undefined) createSecret(file)
  // A disk that keeps no modes shows the new one open too. Going on would
  // replace it at every call, so that no command ever had the secret of the
  // server, and would hand it to every user of the computer besides.
  if (openToOthers(file)) {
    throw new Error(`Other users can read ${file}, and its permissions cannot be changed. Keep the polyglots config on a disk that has file permissions.`)
  }
  // Read back in every case, so what is used is what the next process reads.
  const secret = readSecret(file)
  if (secret === undefined) throw new Error(`Could not create ${file}.`)
  return secret
}

const nonceText = (): string => randomBytes(24).toString('base64url')

function sameText(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  // timingSafeEqual throws on two lengths; the length is no secret.
  return a.length === b.length && timingSafeEqual(a, b)
}

const proofOf = (secret: Buffer, side: 'server' | 'client', nonce: string): string =>
  createHmac('sha256', secret).update(`polyglots-serve-${side}-v1:${nonce}`).digest('base64url')

export interface Challenge {
  nonce: string
  proof: string
}

// Never the header itself, which can say anything, to the person who is about
// to decide.
function browserName(agent: string): string {
  const has = (word: string): boolean => agent.includes(word)
  const isMac = has('Macintosh')
  // In this order, because most of them name the others too. An installed web
  // app of Safari can leave its own name out.
  const browser = has('OPR/')
    ? 'Another browser'
    : has('Edg/')
      ? 'Edge'
      : has('Firefox/')
        ? 'Firefox'
        : has('Chrome/')
          ? 'Chrome'
          : has('Safari/') || (isMac && has('AppleWebKit/'))
            ? 'Safari'
            : 'Another browser'
  const system = isMac ? ' on macOS' : has('Windows NT') ? ' on Windows' : has('Linux') ? ' on Linux' : ''
  return browser + system
}

/**
 * The browser to open the sign-in page in, when the window that asks says that
 * it is one of the two there are. By the brands and not by the User-Agent, in
 * which Brave and others call themselves Chrome: their page would open in a
 * Chrome that is not theirs, where the default browser may well be. Anybody
 * can write the header, and gains no more by it than which of the person's own
 * browsers is signed in.
 */
function askingBrowser(brands: unknown): AskingBrowser | undefined {
  if (typeof brands !== 'string') return undefined
  if (/(^|, ?)"Google Chrome";v=/.test(brands)) return 'chrome'
  return /(^|, ?)"Microsoft Edge";v=/.test(brands) ? 'edge' : undefined
}

interface PendingSignIn extends SignInRequest {
  state: 'pending' | 'allowed' | 'denied'
  until: number
  /** When its window was last heard of. */
  heardAt: number
}

/** The windows that ask to be signed in from another browser, known by the hash of the id each has made. */
function createRequests(now: () => number) {
  const kept = new Map<string, PendingSignIn>()
  const listeners = new Set<() => void>()
  let notice: ReturnType<typeof setTimeout> | undefined
  let ending: ReturnType<typeof setTimeout> | undefined
  const hashOf = (id: string): string => createHash('sha256').update(id).digest('hex')
  const pending = (): Array<[string, PendingSignIn]> => [...kept].filter(([, request]) => request.state === 'pending')

  function changed(): void {
    notice ??= setTimeout(() => {
      notice = undefined
      listeners.forEach((listener) => listener())
    }, NOTICE_EVERY_MS)
    notice.unref()
    waitForEnd()
  }
  // One timer, for the first that ends, and not one for each request, of
  // which there can be any number that were taken back.
  function waitForEnd(): void {
    clearTimeout(ending)
    if (kept.size === 0) return
    const first = Math.min(...[...kept.values()].map((request) => request.until))
    // A timer can be a little early, and would then find nothing to remove.
    ending = setTimeout(() => {
      removeOld()
      waitForEnd()
    }, Math.max(0, first - now()) + 5)
    ending.unref()
  }
  function removeOld(): void {
    const old = [...kept].filter(([, request]) => now() >= request.until)
    for (const [hash] of old) kept.delete(hash)
    // One that was answered was in no list any more.
    if (old.some(([, request]) => request.state === 'pending')) changed()
  }
  function find(id: string): [string, PendingSignIn] | undefined {
    removeOld()
    const hash = hashOf(id)
    const request = kept.get(hash)
    return request && [hash, request]
  }

  return {
    add(id: string, agent: string): string | undefined {
      const had = find(id)
      if (had) return had[1].number
      const waiting = pending()
      if (waiting.length >= MAX_REQUESTS) {
        // Never one whose window still waits. Whoever asks without end would
        // push the person's own out while they look for its number, and could
        // put another question under the pointer in its place.
        const silent = waiting.find(([, request]) => now() - request.heardAt >= SILENT_MS)
        if (!silent) return undefined
        kept.delete(silent[0])
      }
      const hash = hashOf(id)
      const number = String(parseInt(hash.slice(16, 28), 16) % 1_000_000).padStart(6, '0')
      kept.set(hash, { key: hash.slice(0, 16), number, agent, at: Date.now(), state: 'pending', until: now() + REQUEST_MS, heardAt: now() })
      changed()
      return number
    },
    list(): SignInRequest[] {
      removeOld()
      return pending().map(([, { key, number, agent, at }]) => ({ key, number, agent, at }))
    },
    answer(key: string, isAllowed: boolean): boolean {
      removeOld()
      const found = pending().find(([, request]) => request.key === key)
      if (!found) return false
      found[1].state = isAllowed ? 'allowed' : 'denied'
      changed()
      return true
    },
    claim(id: string): PendingSignIn['state'] | undefined {
      const [hash, request] = find(id) ?? []
      if (hash === undefined || request === undefined) return undefined
      request.heardAt = now()
      if (request.state !== 'pending') kept.delete(hash)
      return request.state
    },
    remove(id: string): boolean {
      const found = find(id)
      if (!found) return false
      kept.delete(found[0])
      changed()
      return true
    },
    onChange(listener: () => void): () => void {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

export interface Sessions {
  /** A code to open the page with: good once, for 60 seconds. */
  issueCode(): string
  /** The token for a code, or undefined when the code is unknown, used or late. */
  redeem(code: string): string | undefined
  valid(token: string | undefined): boolean
  /** Proves this server over the caller's nonce, and gives one for the caller to prove itself over. */
  challenge(clientNonce: string): Challenge
  /** Whether the header proves the caller. Any try uses its nonce up. */
  validProof(header: string | undefined): boolean
  /** Whether the page may be opened for a sign-in now: once in 10 seconds. True counts as the one. */
  maySignIn(): boolean
  /** The name of this start of the server. No secret: it only differs from the one before. */
  server: string
  /**
   * A window asks for the token with an id of its own making, which only its
   * hash is kept of. Gives the number to show there, the same for the same
   * id, or undefined when five others wait already.
   */
  requestSignIn(id: string, agent: string): string | undefined
  /** Those that nobody has answered, the oldest first. */
  signInRequests(): SignInRequest[]
  /** The person's answer. False when there is no such request to answer. */
  answerSignIn(key: string, isAllowed: boolean): boolean
  /** What became of the request with this id. An answer is given once, and the request is gone then. */
  claim(id: string): { token: string } | 'pending' | 'denied' | undefined
  /** The window has its token from elsewhere. False when there was no such request. */
  cancelSignIn(id: string): boolean
  /** Says, a moment later, that signInRequests has changed. Returns the way to stop. */
  onRequestsChange(listener: () => void): () => void
}

// The monotonic clock, so a corrected wall clock neither revives a code nor
// holds a sign-in back.
export function createSessions(secret: Buffer, now: () => number = () => performance.now()): Sessions {
  const token = randomBytes(32).toString('base64url')
  // By the digest of the code: a Map compares its keys as text, in a time
  // that could tell how far a guess was right. The nonces are no secret.
  const codes = new Map<string, number>()
  const digest = (code: string): string => createHash('sha256').update(code).digest('base64url')
  const nonces = new Map<string, number>()
  let lastSignIn = -Infinity
  const requests = createRequests(now)

  const issue = (kept: Map<string, number>, keyOf = (value: string) => value): string => {
    // Those nobody came back for, so they do not pile up.
    for (const [key, until] of kept) if (now() >= until) kept.delete(key)
    const value = nonceText()
    kept.set(keyOf(value), now() + ONCE_MS)
    return value
  }
  const take = (kept: Map<string, number>, key: string): boolean => {
    const until = kept.get(key)
    kept.delete(key)
    return until !== undefined && now() < until
  }

  return {
    issueCode: () => issue(codes, digest),
    redeem: (code) => (take(codes, digest(code)) ? token : undefined),
    valid: (given) => given !== undefined && sameText(given, token),
    challenge(clientNonce) {
      const nonce = issue(nonces)
      // A Map keeps its order, so the first is the oldest.
      if (nonces.size > MAX_CHALLENGES) nonces.delete(nonces.keys().next().value!)
      return { nonce, proof: proofOf(secret, 'server', clientNonce) }
    },
    validProof(header) {
      const [nonce = '', proof = '', ...rest] = (header ?? '').split('.')
      return take(nonces, nonce) && rest.length === 0 && sameText(proof, proofOf(secret, 'client', nonce))
    },
    maySignIn() {
      if (now() - lastSignIn < SIGN_IN_EVERY_MS) return false
      lastSignIn = now()
      return true
    },
    server: randomBytes(16).toString('base64url'),
    requestSignIn: requests.add,
    signInRequests: requests.list,
    answerSignIn: requests.answer,
    claim(id) {
      const state = requests.claim(id)
      return state === 'allowed' ? { token } : state
    },
    cancelSignIn: requests.remove,
    onRequestsChange: requests.onChange,
  }
}

/** Opens the address in the browser named, or in the person's default one. */
export type OpenSignIn = (url: string, browser?: AskingBrowser) => void | Promise<void>

export interface SessionRouteOptions {
  // Asked on each request: the port is known only once the server listens.
  port: () => number
  openSignIn?: OpenSignIn
  // A page has its token now, so somebody is there. Without this the server
  // could stop for being idle before the page has opened its event stream.
  onSignIn: () => void
  // Never hears a code: what it is told may be printed, and terminals and
  // logs are kept.
  onError: (err: Error) => void
}

/** The address that signs a page in. Not for a process argument or a terminal: whoever reads it can use the code first. */
export const signInUrl = (port: number, code: string): string => `http://127.0.0.1:${port}/auth?code=${code}`

/** The id in a window's request: 32 bytes, written in the one way there is. It is repeated in no error. */
function requestIdOf(body: unknown): string {
  const id = (body as { request?: unknown } | null | undefined)?.request
  if (typeof id !== 'string' || id.length !== 43 || Buffer.from(id, 'base64url').toString('base64url') !== id) {
    throw new ApiError(400, 'The request to sign in needs an id of 32 bytes.')
  }
  return id
}

const NO_REQUEST = 'This request to sign in was answered already, or is too old.'

/** The routes by which a page gets its token and a command is let in. */
export function sessionRoutes(sessions: Sessions, opts: SessionRouteOptions): Route[] {
  async function openTab(openSignIn: OpenSignIn, browser: AskingBrowser | undefined): Promise<boolean> {
    const code = sessions.issueCode()
    try {
      await openSignIn(signInUrl(opts.port(), code), browser)
      return true
    } catch (err) {
      // The words can hold the address, and the code with it. A new error
      // and not the old one changed, whose stack and cause repeat them.
      const message = err instanceof Error ? err.message : String(err)
      opts.onError(new Error(message.replaceAll(code, '[code]')))
      return false
    }
  }
  // What became of the last tab, for a window that asks in the 10 seconds
  // after it: that tab is for all of them.
  let lastTab = Promise.resolve(false)

  const answerRoute = (word: 'allow' | 'deny'): Route => ({
    method: 'POST',
    path: `/api/session/requests/:key/${word}`,
    handler: ({ params, res }) => {
      if (!sessions.answerSignIn(params.key!, word === 'allow')) throw new ApiError(404, NO_REQUEST)
      res.writeHead(204).end()
    },
  })

  return [
    {
      method: 'POST',
      path: '/api/session',
      open: true,
      handler: ({ body }) => {
        const code = (body as { code?: unknown } | null | undefined)?.code
        const token = typeof code === 'string' ? sessions.redeem(code) : undefined
        if (token === undefined) throw new ApiError(401, 'This link was already used or is too old.')
        opts.onSignIn()
        return { token }
      },
    },
    {
      method: 'GET',
      path: '/api/session/challenge',
      open: true,
      handler: ({ query }) => {
        const client = query.get('client') ?? ''
        const [port, random = ''] = client.split('.', 2)
        // The length has a limit because this proves over whatever it is given.
        if (port !== String(opts.port()) || client !== `${port}.${random}` || !/^[A-Za-z0-9_-]{22,64}$/.test(random)) {
          throw new ApiError(400, 'The challenge is not for this server.')
        }
        return sessions.challenge(client)
      },
    },
    {
      // For a second `polyglots serve --open`: the codes live in the server.
      method: 'POST',
      path: '/api/session/code',
      local: true,
      handler: () => ({ code: sessions.issueCode() }),
    },
    {
      // A page with no token, as after a restart, cannot be given one, since
      // anybody can ask. What it can have is the person's own browser opened
      // with a code. The answer has no code in it, and there is a limit
      // because the asker may be somebody who wants a desktop full of tabs.
      method: 'POST',
      path: '/api/session/request',
      open: true,
      handler: async ({ body, req }): Promise<SignInAnswer> => {
        const wantsTab = (body as { tab?: unknown } | undefined)?.tab !== false
        const number = sessions.requestSignIn(requestIdOf(body), browserName(req.headers['user-agent'] ?? ''))
        if (wantsTab && opts.openSignIn !== undefined && sessions.maySignIn()) lastTab = openTab(opts.openSignIn, askingBrowser(req.headers['sec-ch-ua']))
        const opened = wantsTab && (await lastTab)
        // Only now: a window in the browser of the tab needs no request, so
        // it must not lose its tab to those who took all the places.
        if (number === undefined) throw new ApiError(429, 'Too many windows ask to sign in. Try again in a minute.')
        return { opened, number, server: sessions.server }
      },
    },
    {
      method: 'GET',
      path: '/api/session/requests',
      handler: (): SignInRequests => ({ requests: sessions.signInRequests() }),
    },
    answerRoute('allow'),
    answerRoute('deny'),
    {
      // Open, because the window has no token yet: its id is what lets it in.
      method: 'POST',
      path: '/api/session/claim',
      open: true,
      handler: ({ body, res }): ClaimAnswer | undefined => {
        const id = requestIdOf(body)
        if ((body as { cancel?: unknown }).cancel === true) {
          if (!sessions.cancelSignIn(id)) throw new ApiError(404, NO_REQUEST)
          res.writeHead(204).end()
          return undefined
        }
        const claimed = sessions.claim(id)
        if (claimed === undefined) throw new ApiError(404, NO_REQUEST)
        if (claimed === 'denied') throw new ApiError(403, 'The sign-in was not allowed.')
        if (claimed === 'pending') {
          const waiting: ClaimAnswer = { pending: true, server: sessions.server }
          res.writeHead(202, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(waiting))
          return undefined
        }
        opts.onSignIn()
        return claimed
      },
    },
  ]
}

/** What answers on the port did not prove that it is this person's polyglots. Nothing was sent to it but a nonce. */
export class WrongServerError extends Error {
  constructor(port: number) {
    super(`Something else answers on port ${port}.`)
  }
}

/**
 * Calls a `local` route of the server that runs on the port, from another
 * polyglots process, and gives the parsed answer. Throws WrongServerError
 * when the server does not prove itself, an ApiError when it refuses, and
 * node's own error when nothing answers.
 */
export async function localCall(port: number, secret: Buffer, method: Route['method'], path: string, body?: unknown): Promise<unknown> {
  const client = `${port}.${nonceText()}`
  const asked = await localRequest(port, `/api/session/challenge?client=${client}`, { limit: CHALLENGE_LIMIT }).catch((err: unknown) => {
    if (err instanceof AnswerTooLargeError) throw new WrongServerError(port)
    throw err
  })
  const answer = asked.status === 200 ? (parsed(asked.body) as Partial<Challenge> | null | undefined) : undefined
  if (typeof answer?.nonce !== 'string' || typeof answer.proof !== 'string' || !sameText(answer.proof, proofOf(secret, 'server', client))) {
    throw new WrongServerError(port)
  }
  const res = await localRequest(port, path, {
    method,
    limit: ANSWER_LIMIT,
    headers: {
      origin: `http://127.0.0.1:${port}`,
      'content-type': 'application/json',
      [PROOF_HEADER]: `${answer.nonce}.${proofOf(secret, 'client', answer.nonce)}`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const value = parsed(res.body)
  if (res.status !== 200) {
    const message = (value as { message?: unknown } | null | undefined)?.message
    throw new ApiError(res.status, typeof message === 'string' ? message : `The server answered ${res.status}.`)
  }
  return value
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
