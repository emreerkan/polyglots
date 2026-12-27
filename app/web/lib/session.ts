import type { SignInAnswer } from '../../src/serve/api-types.js'
import { onStoredElsewhere, readStored, store } from './stored.js'

// Who this page is to the server: a token that it sends with every request.
//
// The server makes a new token at each start and keeps it in memory, so the
// one stored here is worth nothing after a restart, and the page is refused.
// It cannot be handed the new one, since anybody can ask. It asks the server
// to open a tab instead: that tab comes with a one-time code in its address,
// exchanges it and stores the token, and every other window hears of it from
// the browser and goes on where it was.
//
// That tab opens in the person's usual browser, which can be another one than
// this window's, and then nothing is heard. So the window shows a number as
// well, and asks the server each second whether a page that is signed in has
// allowed it. Whichever way is first ends the other.
//
// The token is in no address, no log and no error message.

export const TOKEN_KEY = 'polyglots-session'

const CLAIM_EVERY_MS = 1000
// A request is good for two minutes. For a window that nobody looks at, a new
// one each time would open tabs without end.
const MAX_NEW_STARTS = 3

export type SessionState =
  | { status: 'signed-in'; token: string }
  // opening: a tab is on its way, as far as is known. False: none comes, and
  // the person has to open polyglots. number: what a page that is signed in
  // shows of this window, once there is one.
  | { status: 'signing-in'; opening: boolean; number?: string }

export interface Session {
  /** Exchanges the code in the address, or takes up the stored token, or asks for a sign-in. Call it once, before the page is drawn. */
  start(): Promise<void>
  /** The same object until something changes, as React's useSyncExternalStore needs. */
  state(): SessionState
  subscribe(listener: () => void): () => void
  /** The server answered 401 to a request that carried this token. */
  refused(token: string): void
  /** When this page was given its token, by performance.now(). Undefined for one that was stored before. */
  signedInAt(): number | undefined
  /** Stops asking, and listening to other windows. For tests: a page is signed in for as long as it is open. */
  end(): void
}

const post = (path: string, body: unknown, init: RequestInit = {}): Promise<Response> =>
  fetch(path, { ...init, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

async function exchange(code: string): Promise<string | undefined> {
  try {
    const answer = await post('/api/session', { code })
    if (!answer.ok) return undefined
    const { token } = (await answer.json()) as { token?: unknown }
    return typeof token === 'string' ? token : undefined
  } catch {
    return undefined
  }
}

/** What only this window knows, and claims its token with. */
function newRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace('=', '')
}

async function requestSignIn(request: string): Promise<{ opening: boolean; number?: string }> {
  try {
    const answer = await post('/api/session/request', { request })
    // Too many ask, so nobody can allow this one. The tab was opened all the
    // same, and signs a window of its own browser in.
    if (answer.status === 429) return { opening: true }
    if (!answer.ok) return { opening: false }
    const { opened, number } = (await answer.json()) as Partial<SignInAnswer>
    return { opening: opened === true, ...(typeof number === 'string' ? { number } : {}) }
  } catch {
    return { opening: false }
  }
}

/** The token, or what to do without one. */
async function claim(request: string): Promise<{ token: string } | 'wait' | 'denied' | 'gone'> {
  try {
    const answer = await post('/api/session/claim', { request })
    if (answer.status === 403) return 'denied'
    if (answer.status === 404) return 'gone'
    const { token } = (await answer.json()) as { token?: unknown }
    return answer.status === 200 && typeof token === 'string' ? { token } : 'wait'
  } catch {
    // The server may be on its way back.
    return 'wait'
  }
}

export function createSession(): Session {
  let state: SessionState = { status: 'signing-in', opening: true }
  let signedInAt: number | undefined
  let stopHearing = (): void => {}
  // The request that this window waits with. Whatever comes back for another
  // one is not heard any more.
  let asking: { id: string; isRegistered: boolean } | undefined
  let nextClaim: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()

  const become = (next: SessionState): void => {
    state = next
    for (const listener of [...listeners]) listener()
  }
  const signIn = (token: string): void => {
    signedInAt = performance.now()
    become({ status: 'signed-in', token })
  }

  // Sent also while the window closes, which ends every other request.
  const takeBack = (id: string): void => {
    post('/api/session/claim', { request: id, cancel: true }, { keepalive: true }).catch(() => {})
  }
  function stopAsking(): void {
    clearTimeout(nextClaim)
    const was = asking
    asking = undefined
    // Before the server has it there is nothing to take back: see below.
    if (was?.isRegistered) takeBack(was.id)
  }

  // Once each time the page finds itself without a token, and again only when
  // the time of a request is over: each opens a tab on the person's screen.
  async function askForSignIn(startsLeft = MAX_NEW_STARTS): Promise<void> {
    const mine = { id: newRequestId(), isRegistered: false }
    asking = mine
    become({ status: 'signing-in', opening: true })
    const answer = await requestSignIn(mine.id)
    // The token can be here before the answer.
    if (asking !== mine) {
      if (answer.number !== undefined) takeBack(mine.id)
      return
    }
    become({ status: 'signing-in', ...answer })
    if (answer.number === undefined) return
    mine.isRegistered = true
    nextClaim = setTimeout(() => void look(), CLAIM_EVERY_MS)

    async function look(): Promise<void> {
      const claimed = await claim(mine.id)
      if (asking !== mine) return
      if (claimed === 'wait') {
        nextClaim = setTimeout(() => void look(), CLAIM_EVERY_MS)
        return
      }
      // The server has forgotten the request with this answer.
      asking = undefined
      if (typeof claimed === 'object') {
        // For the other windows of this browser, too.
        store(TOKEN_KEY, claimed.token)
        signIn(claimed.token)
      } else if (claimed === 'gone' && startsLeft > 0) await askForSignIn(startsLeft - 1)
      // Its number is good for nothing any more.
      else become({ status: 'signing-in', opening: false })
    }
  }

  // Not the end of the waiting: the browser can bring a closed page back, and
  // it finds its request gone then, and makes another.
  const onLeave = (): void => {
    if (asking?.isRegistered) takeBack(asking.id)
  }

  return {
    state: () => state,

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    async start() {
      stopHearing = onStoredElsewhere(TOKEN_KEY, (token) => {
        // Not when it is forgotten: another window was refused first, and
        // this one finds out by itself with its next request.
        if (token === null) return
        stopAsking()
        signIn(token)
      })
      window.addEventListener('pagehide', onLeave)
      let token: string | null | undefined
      if (location.pathname === '/auth') {
        const code = new URLSearchParams(location.search).get('code')
        // At once and not after the answer: a code is good once, and must not
        // stay in the address bar or in the history when the exchange fails.
        history.replaceState(null, '', '/')
        if (code !== null) token = await exchange(code)
        if (token !== undefined && token !== null) {
          store(TOKEN_KEY, token)
          signIn(token)
          return
        }
      }
      token = readStored(TOKEN_KEY)
      if (token === null) await askForSignIn()
      else become({ status: 'signed-in', token })
    },

    refused(token) {
      // The answer to a request from before: there is a newer token by now, or
      // the first of several refusals has been here.
      if (state.status !== 'signed-in' || state.token !== token) return
      const stored = readStored(TOKEN_KEY)
      if (stored !== null && stored !== token) {
        become({ status: 'signed-in', token: stored })
        return
      }
      store(TOKEN_KEY, null)
      void askForSignIn()
    },

    signedInAt: () => signedInAt,

    end() {
      stopAsking()
      stopHearing()
      window.removeEventListener('pagehide', onLeave)
    },
  }
}

/** The page's own. */
export const session = createSession()
