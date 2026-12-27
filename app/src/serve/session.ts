import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { serveSecretFile } from '../paths.js'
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
const CALL_TIMEOUT_MS = 10_000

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

/** The secret that polyglots commands prove themselves with, created on first use and readable by its owner only. */
export function loadSecret(file: string = serveSecretFile()): Buffer {
  if (readSecret(file) === undefined) createSecret(file)
  // A restore or a copy can widen the mode. Windows has no such bits, and
  // keeps the file to its owner through the profile folder's own rights.
  if (process.platform !== 'win32' && (statSync(file).mode & 0o077) !== 0) chmodSync(file, 0o600)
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
}

// The monotonic clock, so a corrected wall clock neither revives a code nor
// holds a sign-in back.
export function createSessions(secret: Buffer, now: () => number = () => performance.now()): Sessions {
  const token = randomBytes(32).toString('base64url')
  const codes = new Map<string, number>()
  const nonces = new Map<string, number>()
  let lastSignIn = -Infinity

  const issue = (kept: Map<string, number>): string => {
    // Those nobody came back for, so they do not pile up.
    for (const [value, until] of kept) if (now() >= until) kept.delete(value)
    const value = nonceText()
    kept.set(value, now() + ONCE_MS)
    return value
  }
  const take = (kept: Map<string, number>, value: string): boolean => {
    const until = kept.get(value)
    kept.delete(value)
    return until !== undefined && now() < until
  }

  return {
    issueCode: () => issue(codes),
    redeem: (code) => (take(codes, code) ? token : undefined),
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
  }
}

export interface SessionRouteOptions {
  // Asked on each request: the port is known only once the server listens.
  port: () => number
  openSignIn?: (url: string) => void | Promise<void>
  onError: (err: unknown) => void
}

/** The routes by which a page gets its token and a command is let in. */
export function sessionRoutes(sessions: Sessions, opts: SessionRouteOptions): Route[] {
  return [
    {
      method: 'POST',
      path: '/api/session',
      open: true,
      handler: ({ body }) => {
        const code = (body as { code?: unknown } | null | undefined)?.code
        const token = typeof code === 'string' ? sessions.redeem(code) : undefined
        if (token === undefined) throw new ApiError(401, 'This link was already used or is too old.')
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
      handler: async () => {
        if (opts.openSignIn === undefined) return { opened: false }
        if (!sessions.maySignIn()) throw new ApiError(429, 'A sign-in was opened a moment ago. Try again in 10 seconds.')
        try {
          await opts.openSignIn(`http://127.0.0.1:${opts.port()}/auth?code=${sessions.issueCode()}`)
          return { opened: true }
        } catch (err) {
          // Not in the answer: the words can hold the address, and the code
          // with it.
          opts.onError(err)
          return { opened: false }
        }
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
 * what fetch throws when nothing answers.
 */
export async function localCall(
  port: number,
  secret: Buffer,
  method: Route['method'],
  path: string,
  body?: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  const base = `http://127.0.0.1:${port}`
  const client = `${port}.${nonceText()}`
  // No redirect is followed: the proof is for this server alone. And a
  // program that takes the connection and says nothing must not hang the
  // command.
  const asked = await fetchImpl(`${base}/api/session/challenge?client=${client}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  })
  const answer = asked.status === 200 ? ((await asked.json().catch(() => undefined)) as Partial<Challenge> | null | undefined) : undefined
  if (typeof answer?.nonce !== 'string' || typeof answer.proof !== 'string' || !sameText(answer.proof, proofOf(secret, 'server', client))) {
    throw new WrongServerError(port)
  }
  const res = await fetchImpl(`${base}${path}`, {
    method,
    redirect: 'manual',
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    headers: {
      origin: base,
      'content-type': 'application/json',
      [PROOF_HEADER]: `${answer.nonce}.${proofOf(secret, 'client', answer.nonce)}`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const value = (await res.json()) as unknown
  if (!res.ok) {
    const message = (value as { message?: unknown } | null)?.message
    throw new ApiError(res.status, typeof message === 'string' ? message : `The server answered ${res.status}.`)
  }
  return value
}
