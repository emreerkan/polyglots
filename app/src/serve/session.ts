import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { serveSecretFile } from '../paths.js'
import { ApiError, type Route } from './router.js'

// Who may use the server. The fences keep other web sites out, but another
// user of the same computer can reach the port with any headers they like.
// What they cannot do is read a file in this person's config folder, so the
// right to use the server comes from a secret kept there.
//
// The page cannot read that file either. The command opens it with a code in
// the address, which is visible to other users through ps while the opener
// lives, and so works once and for a minute. The page exchanges it for the
// token, keeps that in its own storage and sends it as a header. Not as a
// cookie: a cookie ignores the port, so the browser would hand it to any
// other server on 127.0.0.1.
//
// The token is derived from the secret and not random, so an installed app
// that kept it still works after the server restarts, and a second `polyglots
// serve` can work it out from the file. Deleting the file ends every session.

export const SESSION_HEADER = 'x-polyglots-session'

const SECRET_BYTES = 32
const CODE_MS = 60_000

// The secret in the file, or undefined when there is none to use. A file of
// any other length is one a full disk or an editor damaged, and must not be a
// key: with an empty one, anybody can compute the token.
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

/** The secret every token comes from, created on first use and readable by its owner only. */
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

/** The session token. The version in the text lets a later release end every session made before it. */
export function tokenFor(secret: Buffer): string {
  return createHmac('sha256', secret).update('polyglots-serve-session-v1').digest('base64url')
}

export interface Sessions {
  /** A code to open the page with: good once, for 60 seconds. */
  issueCode(): string
  /** The token for a code, or undefined when the code is unknown, used or late. */
  redeem(code: string): string | undefined
  valid(token: string | undefined): boolean
}

export function createSessions(secret: Buffer, now: () => number = Date.now): Sessions {
  const token = tokenFor(secret)
  const expected = Buffer.from(token)
  const codes = new Map<string, number>()
  return {
    issueCode() {
      // The codes nobody came back for, so they do not pile up.
      for (const [code, until] of codes) if (now() >= until) codes.delete(code)
      const code = randomBytes(24).toString('base64url')
      codes.set(code, now() + CODE_MS)
      return code
    },
    redeem(code) {
      const until = codes.get(code)
      codes.delete(code)
      return until !== undefined && now() < until ? token : undefined
    },
    valid(given) {
      if (given === undefined) return false
      const bytes = Buffer.from(given)
      // timingSafeEqual throws on two lengths; the length is no secret.
      return bytes.length === expected.length && timingSafeEqual(bytes, expected)
    },
  }
}

/** The two routes that hand sessions out. */
export function sessionRoutes(sessions: Sessions): Route[] {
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
      // For a second `polyglots serve --open`, which has the token from the
      // file but not the codes, since those live in the running server.
      method: 'POST',
      path: '/api/session/code',
      handler: () => ({ code: sessions.issueCode() }),
    },
  ]
}
