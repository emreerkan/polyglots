// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession, TOKEN_KEY, type Session } from '../../../web/lib/session.js'
import { json, otherTabStores, serve } from '../helpers.js'

let session: Session

beforeEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '/')
  session = createSession()
})

afterEach(() => {
  session.end()
  vi.unstubAllGlobals()
})

const address = () => location.pathname + location.search

describe('a page opened with a code', () => {
  it('exchanges the code, keeps the token and shows the address without it', async () => {
    history.replaceState(null, '', '/auth?code=once')
    const asked = serve(() => json({ token: 'T1' }))
    await session.start()
    expect(asked.map((a) => [a.method, a.path, a.body, a.headers.get('content-type')])).toEqual([
      ['POST', '/api/session', '{"code":"once"}', 'application/json'],
    ])
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T1' })
    expect(localStorage.getItem(TOKEN_KEY)).toBe('T1')
    expect(address()).toBe('/')
  })

  // A code is good once, so an address kept in the history or reloaded says
  // nothing but that it was used.
  it('takes the code out of the address before the answer is there', () => {
    history.replaceState(null, '', '/auth?code=once')
    serve(() => new Promise(() => {}))
    const push = vi.spyOn(history, 'pushState')
    void session.start()
    expect(address()).toBe('/')
    expect(push).not.toHaveBeenCalled()
    push.mockRestore()
    expect(session.state().status).toBe('signing-in')
  })

  it('asks for a sign-in when the code is refused', async () => {
    history.replaceState(null, '', '/auth?code=old')
    const asked = serve(({ path }) => (path === '/api/session' ? json({ message: 'too old' }, 401) : json({ opened: true })))
    await session.start()
    expect(asked.map((a) => a.path)).toEqual(['/api/session', '/api/session/request'])
    expect(session.state()).toEqual({ status: 'signing-in', opening: true })
  })

  it('goes on with the token it has when the code is refused', async () => {
    localStorage.setItem(TOKEN_KEY, 'T1')
    history.replaceState(null, '', '/auth?code=old')
    serve(() => json({ message: 'too old' }, 401))
    await session.start()
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T1' })
  })
})

describe('a page with no code', () => {
  it('starts with the token of the last time, and asks nothing', async () => {
    localStorage.setItem(TOKEN_KEY, 'T1')
    history.replaceState(null, '', '/review/12')
    const asked = serve(() => json(null))
    await session.start()
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T1' })
    expect([asked, address()]).toEqual([[], '/review/12'])
  })

  it('asks once for a sign-in tab when it has no token', async () => {
    const asked = serve(() => json({ opened: true }))
    await session.start()
    expect(asked.map((a) => [a.method, a.path])).toEqual([['POST', '/api/session/request']])
    expect(session.state()).toEqual({ status: 'signing-in', opening: true })
  })

  // The server opens one tab in ten seconds. Another window asked just now,
  // and its tab signs this one in too.
  it('takes "too many" as asked already', async () => {
    serve(() => json({ message: 'a moment ago' }, 429))
    await session.start()
    expect(session.state()).toEqual({ status: 'signing-in', opening: true })
  })

  it.each([
    ['the server cannot open one', () => json({ opened: false })],
    ['the server fails', () => json({ message: 'no' }, 500)],
    ['nothing answers', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('knows that no tab comes when %s', async (_, answer) => {
    const asked = serve(answer)
    await session.start()
    expect(session.state()).toEqual({ status: 'signing-in', opening: false })
    expect(asked).toHaveLength(1)
  })

  it('takes the token that another tab stores, where it is', async () => {
    history.replaceState(null, '', '/review/12')
    serve(() => json({ opened: true }))
    await session.start()
    const heard = vi.fn()
    session.subscribe(heard)
    otherTabStores('something-else', 'x')
    expect(session.state().status).toBe('signing-in')
    otherTabStores(TOKEN_KEY, 'T2')
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T2' })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(address()).toBe('/review/12')
  })
})

describe('a token the server refuses', () => {
  beforeEach(() => localStorage.setItem(TOKEN_KEY, 'T1'))

  it('is forgotten, and a sign-in is asked for once, however many requests it fails', async () => {
    const asked = serve(() => json({ opened: true }))
    await session.start()
    session.refused('T1')
    session.refused('T1')
    await vi.waitFor(() => expect(session.state()).toEqual({ status: 'signing-in', opening: true }))
    session.refused('T1')
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(asked.map((a) => a.path)).toEqual(['/api/session/request'])
  })

  // An answer to a request that went out with the old one.
  it('leaves a newer one alone', async () => {
    const asked = serve(() => json({ opened: true }))
    await session.start()
    otherTabStores(TOKEN_KEY, 'T2')
    session.refused('T1')
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T2' })
    expect(asked).toEqual([])
  })

  it('gives way to a newer one that another tab stored and this one has not heard of', async () => {
    const asked = serve(() => json({ opened: true }))
    await session.start()
    localStorage.setItem(TOKEN_KEY, 'T2')
    session.refused('T1')
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T2' })
    expect([asked, localStorage.getItem(TOKEN_KEY)]).toEqual([[], 'T2'])
  })

  // Another window found out first. This one's own next request will too.
  it('stays in use here when another tab forgets it', async () => {
    serve(() => json(null))
    await session.start()
    otherTabStores(TOKEN_KEY, null)
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T1' })
  })
})

it('works for as long as the page is open in a browser that stores nothing', async () => {
  history.replaceState(null, '', '/auth?code=once')
  serve(() => json({ token: 'T1' }))
  vi.stubGlobal('localStorage', {
    getItem: () => { throw new DOMException('denied', 'SecurityError') },
    setItem: () => { throw new DOMException('denied', 'SecurityError') },
    removeItem: () => { throw new DOMException('denied', 'SecurityError') },
  })
  await session.start()
  expect(session.state()).toEqual({ status: 'signed-in', token: 'T1' })
})
