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
// That tab opens in this window's browser when it is Chrome or Edge, and in
// the person's usual one otherwise. That can be another one, and then nothing
// is heard. So the window shows a number as well, and asks the server each
// second whether a page that is signed in has allowed it. Whichever way is
// first ends the other.
//
// The token is in no address, no log and no error message.

export const TOKEN_KEY = 'polyglots-session'

const CLAIM_EVERY_MS = 1000
// A request is good for two minutes. For a window that nobody looks at, a new
// one each time would open tabs without end.
const MAX_NEW_STARTS = 3
const REGISTER_EVERY_MS = 2000
// Before asking for a place again. The last one stays.
const AGAIN_MS = [5000, 10_000, 20_000, 30_000]
// The server answers a claim from its memory, and a registration once the
// browser was told to open a tab. Whoever takes longer for a claim is most
// likely not it, and could keep an old number on the screen by saying nothing.
//
// This and the server's name stop somebody who listened on the port while no
// server ran, and who then hangs up or falls silent. They do not stop one who
// keeps the connection that the browser has already made. The browser goes on
// using it when the real server is back, so they can answer each claim under
// the old name, pass the id on, and be given the token when the person allows
// the number that this window still shows. That takes another user of the same
// computer, and nothing in this file can tell them from the server.
const CLAIM_WAIT_MS = 2000
const REGISTER_WAIT_MS = 30_000
// After this long without an answer the number is asked for again before it
// is shown to somebody who comes back.
const STALE_MS = 3500

export type SessionState =
  | { status: 'signed-in'; token: string }
  // opening: a tab is on its way, as far as is known. False: none comes, and
  // the person has to open polyglots. number: what a page that is signed in
  // shows of this window, while there is one. ended: nothing more happens by
  // itself, because the person said no, or nobody said anything.
  | { status: 'signing-in'; opening: boolean; number?: string; ended?: 'denied' | 'expired' }

export interface Session {
  /** Exchanges the code in the address, or takes up the stored token, or asks for a sign-in. Call it once, before the page is drawn. */
  start(): Promise<void>
  /** The same object until something changes, as React's useSyncExternalStore needs. */
  state(): SessionState
  subscribe(listener: () => void): () => void
  /** Asks for a sign-in again, when the last one has ended. */
  tryAgain(): void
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

/**
 * What this window claims its token with. Nobody can guess it, but whoever
 * answers on the port is asked with it, and so learns it.
 */
function newRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace('=', '')
}

/** Asks, and waits for the whole answer, but not longer than this. Undefined when none came. */
async function ask(path: string, body: unknown, ms: number): Promise<{ status: number; value: Record<string, unknown> } | undefined> {
  const ending = new AbortController()
  const timer = setTimeout(() => ending.abort(), ms)
  try {
    const answer = await post(path, body, { signal: ending.signal })
    const value = (await answer.json().catch(() => null)) as Record<string, unknown> | null
    return ending.signal.aborted ? undefined : { status: answer.status, value: value ?? {} }
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

interface Registered {
  number: string
  /** Which start of the server has the request. */
  server: string
}

async function requestSignIn(request: string, wantsTab: boolean): Promise<{ opening: boolean; registered?: Registered }> {
  const answer = await ask('/api/session/request', wantsTab ? { request } : { request, tab: false }, REGISTER_WAIT_MS)
  // Too many ask, so nobody can allow this one. The tab was opened all the
  // same, and signs a window of its own browser in.
  if (answer?.status === 429) return { opening: true }
  if (answer?.status !== 200) return { opening: false }
  const { opened, number, server } = answer.value as Partial<SignInAnswer>
  return { opening: opened === true, ...(typeof number === 'string' && typeof server === 'string' ? { registered: { number, server } } : {}) }
}

/** The token, or what to do without one. */
async function claim(request: string, server: string): Promise<{ token: string } | 'pending' | 'denied' | 'gone' | 'other server' | 'no answer'> {
  const answer = await ask('/api/session/claim', { request }, CLAIM_WAIT_MS)
  if (answer?.status === 403) return 'denied'
  if (answer?.status === 404) return 'gone'
  if (answer?.status === 202) return answer.value.server === server ? 'pending' : 'other server'
  const token = answer?.status === 200 ? answer.value.token : undefined
  // The server may be on its way back.
  return typeof token === 'string' ? { token } : 'no answer'
}

export function createSession(): Session {
  let state: SessionState = { status: 'signing-in', opening: true }
  let signedInAt: number | undefined
  let stopHearing = (): void => {}
  // The request that this window waits with. Whatever comes back for another
  // one is not heard any more. lookNow is there once the server has it.
  let asking: { id: string; lookNow?: () => void } | undefined
  let nextClaim: ReturnType<typeof setTimeout> | undefined
  let registeredAt = -Infinity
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
    if (was?.lookNow) takeBack(was.id)
  }

  // Once each time the page finds itself without a token, and again only when
  // a request is over: each opens a tab on the person's screen. `again` is for
  // one that got no place. It waits, and wants no tab.
  async function askForSignIn(startsLeft = MAX_NEW_STARTS, again?: { opening: boolean; tries: number }): Promise<void> {
    const mine: NonNullable<typeof asking> = { id: newRequestId() }
    asking = mine
    if (!again) become({ status: 'signing-in', opening: true })
    // Whoever answers on the port could otherwise have the window ask without
    // a pause, by the answers that end a request.
    const wait = Math.max(again ? AGAIN_MS[Math.min(again.tries, AGAIN_MS.length) - 1]! : 0, registeredAt + REGISTER_EVERY_MS - performance.now())
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait))
      if (asking !== mine) return
    }
    registeredAt = performance.now()
    const answer = await requestSignIn(mine.id, again === undefined)
    const { registered } = answer
    // The token can be here before the answer.
    if (asking !== mine) {
      if (registered) takeBack(mine.id)
      return
    }
    const opening = again?.opening ?? answer.opening
    if (!registered) {
      if (!again) become({ status: 'signing-in', opening })
      void askForSignIn(startsLeft, { opening, tries: (again?.tries ?? 0) + 1 })
      return
    }

    // The number is there only while somebody answers under the name of the
    // server that made it. After that another can know the id, and the next
    // server would give it the same number. The name is no proof: whoever has
    // asked that server knows it too (see CLAIM_WAIT_MS).
    let confirmedAt = performance.now()
    const show = (isConfirmed: boolean): void => {
      if (isConfirmed) confirmedAt = performance.now()
      const isShown = state.status === 'signing-in' && state.number !== undefined
      if (isShown !== isConfirmed) become({ status: 'signing-in', opening, ...(isConfirmed ? { number: registered.number } : {}) })
    }
    show(true)

    let isLooking = false
    async function look(): Promise<void> {
      isLooking = true
      const claimed = await claim(mine.id, registered!.server)
      isLooking = false
      if (asking !== mine) return
      if (claimed === 'pending' || claimed === 'no answer') {
        show(claimed === 'pending')
        lookLater()
        return
      }
      asking = undefined
      if (typeof claimed === 'object') {
        // For the other windows of this browser, too.
        store(TOKEN_KEY, claimed.token)
        signIn(claimed.token)
        return
      }
      // Whoever has the id by now asks this server with it.
      if (claimed === 'other server') takeBack(mine.id)
      if (claimed !== 'denied' && startsLeft > 0) void askForSignIn(startsLeft - 1)
      // Its number is good for nothing any more.
      else become({ status: 'signing-in', opening: false, ended: claimed === 'denied' ? 'denied' : 'expired' })
    }
    const lookLater = (): void => {
      nextClaim = setTimeout(() => void look(), CLAIM_EVERY_MS)
    }
    mine.lookNow = () => {
      if (performance.now() - confirmedAt < STALE_MS) return
      show(false)
      if (isLooking) return
      clearTimeout(nextClaim)
      void look()
    }
    lookLater()
  }

  // Not the end of the waiting: the browser can bring a closed page back, and
  // it finds its request gone then, and makes another.
  const onLeave = (): void => {
    if (asking?.lookNow) takeBack(asking.id)
  }
  // The timers of a hidden window hardly run, so what it shows can be a minute
  // old when the person turns to it to compare the number.
  const onSeen = (): void => {
    if (document.visibilityState === 'visible') asking?.lookNow?.()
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
      document.addEventListener('visibilitychange', onSeen)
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

    tryAgain() {
      if (state.status === 'signing-in' && state.ended !== undefined) void askForSignIn()
    },

    signedInAt: () => signedInAt,

    end() {
      stopAsking()
      registeredAt = -Infinity
      stopHearing()
      window.removeEventListener('pagehide', onLeave)
      document.removeEventListener('visibilitychange', onSeen)
    },
  }
}

/** The page's own. */
export const session = createSession()
