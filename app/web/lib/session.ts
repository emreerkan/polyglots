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
// The token is in no address, no log and no error message.

export const TOKEN_KEY = 'polyglots-session'

export type SessionState =
  | { status: 'signed-in'; token: string }
  // opening: a tab is on its way, as far as is known. False: none comes, and
  // the person has to open polyglots.
  | { status: 'signing-in'; opening: boolean }

export interface Session {
  /** Exchanges the code in the address, or takes up the stored token, or asks for a sign-in. Call it once, before the page is drawn. */
  start(): Promise<void>
  /** The same object until something changes, as React's useSyncExternalStore needs. */
  state(): SessionState
  subscribe(listener: () => void): () => void
  /** The server answered 401 to a request that carried this token. */
  refused(token: string): void
  /** Stops listening to other windows. For tests: a page is signed in for as long as it is open. */
  end(): void
}

const post = (path: string, body: unknown): Promise<Response> =>
  fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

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

// Whether a tab is on its way.
async function requestSignIn(): Promise<boolean> {
  try {
    const answer = await post('/api/session/request', {})
    // The server opens one tab in ten seconds. Another window has just asked,
    // and the tab it gets signs this one in too.
    if (answer.status === 429) return true
    return answer.ok && ((await answer.json()) as { opened?: unknown }).opened === true
  } catch {
    return false
  }
}

export function createSession(): Session {
  let state: SessionState = { status: 'signing-in', opening: true }
  let stopHearing = (): void => {}
  const listeners = new Set<() => void>()

  const become = (next: SessionState): void => {
    state = next
    for (const listener of [...listeners]) listener()
  }

  // Once each time the page finds itself without a token, and not again from
  // here: every request that is granted opens a tab on the person's screen.
  async function askForSignIn(): Promise<void> {
    become({ status: 'signing-in', opening: true })
    const opening = await requestSignIn()
    // The token can be here before the answer.
    if (state.status === 'signing-in' && !opening) become({ status: 'signing-in', opening })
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
        if (token !== null) become({ status: 'signed-in', token })
      })
      let token: string | null | undefined
      if (location.pathname === '/auth') {
        const code = new URLSearchParams(location.search).get('code')
        // At once and not after the answer: a code is good once, and must not
        // stay in the address bar or in the history when the exchange fails.
        history.replaceState(null, '', '/')
        if (code !== null) token = await exchange(code)
        if (token !== undefined && token !== null) store(TOKEN_KEY, token)
      }
      token ??= readStored(TOKEN_KEY)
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

    end: () => stopHearing(),
  }
}

/** The page's own. */
export const session = createSession()
