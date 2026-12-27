// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession, TOKEN_KEY, type Session } from '../../../web/lib/session.js'
import { json, otherTabStores, serve, type Asked } from '../helpers.js'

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

  // There was no place for its request, but the tab is opened all the same.
  it('waits for the tab without a number when too many ask', async () => {
    serve(() => json({ message: 'too many' }, 429))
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

describe('a window that waits', () => {
  const ID = /^[A-Za-z0-9_-]{43}$/
  type Claim = () => Response | Promise<Response>
  let asked: Asked[]
  let claim: Claim
  let request: (n: number) => Response | Promise<Response>
  const sent = (path: string) => asked.filter((a) => a.path === `/api/session/${path}`).map((a) => JSON.parse(a.body as string) as { request: string; cancel?: true })
  const claims = () => sent('claim').filter((c) => !c.cancel)
  const cancels = () => sent('claim').filter((c) => c.cancel)
  const waiting = () => json({ pending: true, server: 'S1' }, 202)

  beforeEach(() => {
    vi.useFakeTimers()
    claim = waiting
    request = (n) => json({ opened: true, number: `00000${n}`, server: 'S1' })
    let n = 0
    asked = serve(({ path, body }) => {
      if (path === '/api/session/request') return request(++n)
      return (body as string).includes('cancel') ? new Response(null, { status: 204 }) : claim()
    })
  })
  afterEach(() => void vi.useRealTimers())
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

  it('has the number of its request, and asks once a second whether it was allowed', async () => {
    await session.start()
    expect(session.state()).toEqual({ status: 'signing-in', opening: true, number: '000001' })
    const [{ request }] = sent('request') as [{ request: string }]
    expect(request).toMatch(ID)
    expect(sent('request')).toEqual([{ request }])
    await pass(3000)
    expect(claims()).toEqual([{ request }, { request }, { request }])
  })

  it('goes on where it was once it is allowed, and signs the other windows of its browser in', async () => {
    history.replaceState(null, '', '/review/12')
    await session.start()
    expect(session.signedInAt()).toBeUndefined()
    claim = () => json({ token: 'T9' })
    await pass(1000)
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T9' })
    expect(session.signedInAt()).toBe(performance.now())
    expect([localStorage.getItem(TOKEN_KEY), address()]).toEqual(['T9', '/review/12'])
    await pass(10_000)
    expect([claims().length, cancels().length]).toEqual([1, 0])
  })

  it('takes its request back when another tab brings the token first', async () => {
    await session.start()
    const [{ request }] = sent('request') as [{ request: string }]
    otherTabStores(TOKEN_KEY, 'T2')
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T2' })
    await pass(10_000)
    expect(sent('claim')).toEqual([{ request, cancel: true }])
  })

  // Sent before the server has the request, it would take back nothing.
  it('takes it back also when the token comes before the number', async () => {
    let answer!: (r: Response) => void
    asked = serve(({ path }) => (path === '/api/session/request' ? new Promise((r) => (answer = r)) : new Response(null, { status: 204 })))
    const started = session.start()
    await pass(0)
    otherTabStores(TOKEN_KEY, 'T2')
    expect(cancels()).toEqual([])
    answer(json({ opened: true, number: '000001', server: 'S1' }))
    await started
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T2' })
    expect(cancels()).toHaveLength(1)
    await pass(5000)
    expect(claims()).toEqual([])
  })

  it('never asks a second time before the answer to the first is there', async () => {
    let answer!: (r: Response) => void
    claim = () => new Promise((r) => (answer = r))
    await session.start()
    await pass(2500)
    expect(claims()).toHaveLength(1)
    answer(waiting())
    await pass(1000)
    expect(claims()).toHaveLength(2)
  })

  it('begins again with another id when its time is over, three times, and then says so', async () => {
    claim = () => json({ message: 'too old' }, 404)
    await session.start()
    await pass(2000)
    expect(session.state()).toEqual({ status: 'signing-in', opening: true, number: '000002' })
    await pass(60_000)
    expect(session.state()).toEqual({ status: 'signing-in', opening: false, ended: 'expired' })
    const ids = sent('request').map((r) => r.request)
    expect([ids.length, new Set(ids).size]).toEqual([4, 4])
    expect(claims().map((c) => c.request)).toEqual(ids)
  })

  it('stops when it is not allowed', async () => {
    claim = () => json({ message: 'no' }, 403)
    await session.start()
    await pass(60_000)
    expect(session.state()).toEqual({ status: 'signing-in', opening: false, ended: 'denied' })
    expect([sent('request').length, claims().length]).toEqual([1, 1])
    // Until the person wants another try, which has a tab of its own.
    session.tryAgain()
    claim = waiting
    await pass(0)
    expect(session.state()).toEqual({ status: 'signing-in', opening: true, number: '000002' })
    expect(sent('request')[1]).not.toHaveProperty('tab')
    // Nothing to try while it is asking.
    session.tryAgain()
    await pass(1500)
    expect(sent('request')).toHaveLength(2)
  })

  it.each([
    ['fails', () => json({ message: 'no' }, 500)],
    ['does not answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['says something else', () => json({ token: 5 })],
  ] as Array<[string, Claim]>)('goes on asking when the server %s', async (_, answer) => {
    claim = answer
    await session.start()
    await pass(2000)
    // Nobody stands for the number now: the server may be another one by the
    // time it answers.
    expect(session.state()).toEqual({ status: 'signing-in', opening: true })
    claim = waiting
    await pass(1000)
    expect(session.state()).toEqual({ status: 'signing-in', opening: true, number: '000001' })
    claim = () => json({ token: 'T9' })
    await pass(1000)
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T9' })
  })

  // The question on the other page would stay for two minutes, for a window
  // that is not there.
  it('takes its request back when it is closed', async () => {
    await session.start()
    window.dispatchEvent(new Event('pagehide'))
    expect(cancels()).toHaveLength(1)
  })

  it('stops when it ends', async () => {
    await session.start()
    session.end()
    await pass(10_000)
    expect([claims().length, cancels().length]).toEqual([0, 1])
  })

  it('keeps the token that another tab brings while it is asking', async () => {
    let answer!: (r: Response) => void
    claim = () => new Promise((r) => (answer = r))
    await session.start()
    await pass(1000)
    otherTabStores(TOKEN_KEY, 'T2')
    answer(json({ token: 'T9' }))
    await pass(5000)
    expect(session.state()).toEqual({ status: 'signed-in', token: 'T2' })
    expect(localStorage.getItem(TOKEN_KEY)).toBe('T2')
    expect([claims().length, cancels().length, sent('request').length]).toEqual([1, 1, 1])
  })

  // Somebody else can listen on the port while no server runs, and learns the
  // id from the question. Once they hang up and the next server answers under
  // its own name, the number must not be shown any more. It does not stop one
  // who keeps the connection and repeats the old name: see the header of
  // src/serve/session.ts.
  it.each([
    ['another server', () => json({ pending: true, server: 'S2' }, 202)],
    ['one that does not say who it is', () => json({ pending: true }, 202)],
  ] as Array<[string, Claim]>)('drops its id at once when %s answers, and is not made to hurry', async (_, other) => {
    await session.start()
    const [{ request: first }] = sent('request') as [{ request: string }]
    claim = other
    await pass(1000)
    expect(session.state()).toEqual({ status: 'signing-in', opening: true })
    await pass(999)
    expect(sent('request')).toHaveLength(1)
    await pass(1)
    expect(sent('request')).toHaveLength(2)
    expect(session.state()).toEqual({ status: 'signing-in', opening: true, number: '000002' })
    await pass(60_000)
    expect(claims().filter((c) => c.request === first)).toHaveLength(1)
    // It counts as a new start, so there is an end to it.
    expect(sent('request')).toHaveLength(4)
    expect(session.state()).toMatchObject({ ended: 'expired' })
  })

  // Or by silence alone they could keep the number on the screen, over the
  // start of the next server. One who answers under the old name still can.
  it('does not wait for one that takes the question and says nothing', async () => {
    await session.start()
    claim = () => new Promise(() => {})
    await pass(2999)
    expect(session.state()).toMatchObject({ number: '000001' })
    await pass(1)
    expect(session.state()).toEqual({ status: 'signing-in', opening: true })
    await pass(1000)
    expect(claims()).toHaveLength(2)
  })

  it('is not driven round by one that hands out tokens and refuses them', async () => {
    claim = () => json({ token: 'bad' })
    await session.start()
    const stop = session.subscribe(() => {
      const state = session.state()
      if (state.status === 'signed-in') session.refused(state.token)
    })
    await pass(10_000)
    stop()
    expect(sent('request').length).toBeLessThanOrEqual(6)
  })

  // A hidden window asks seldom, and what it shows can be old when the person
  // comes to compare it.
  it('asks at once when it is looked at again, and shows its number after that', async () => {
    await session.start()
    let answer!: (r: Response) => void
    claim = () => new Promise((r) => (answer = r))
    // The clock of the timers stands, as it nearly does in a hidden window.
    const late = performance.now() + 30_000
    const clock = vi.spyOn(performance, 'now').mockReturnValue(late)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(session.state()).toEqual({ status: 'signing-in', opening: true })
    expect(claims()).toHaveLength(1)
    document.dispatchEvent(new Event('visibilitychange'))
    await pass(0)
    expect(claims()).toHaveLength(1)
    answer(waiting())
    await pass(0)
    expect(session.state()).toMatchObject({ number: '000001' })
    clock.mockRestore()
  })

  it.each([
    ['there is no place', () => json({ message: 'too many' }, 429), true],
    ['nothing answers', () => Promise.reject(new TypeError('Failed to fetch')), false],
  ] as Array<[string, Claim, boolean]>)('asks for a place again, ever slower and with no other tab, when %s', async (_, answer, opening) => {
    request = answer
    await session.start()
    const at: number[] = []
    for (let second = 1; second <= 100; second++) {
      const before = sent('request').length
      await pass(1000)
      if (sent('request').length > before) at.push(second)
    }
    expect(at).toEqual([5, 15, 35, 65, 95])
    expect(sent('request').map((r) => (r as { tab?: boolean }).tab)).toEqual([undefined, false, false, false, false, false])
    expect(session.state()).toEqual({ status: 'signing-in', opening })
    request = () => json({ opened: false, number: '000009', server: 'S1' })
    await pass(30_000)
    expect(session.state()).toEqual({ status: 'signing-in', opening, number: '000009' })
  })
})

it('knows when it was given its token, and nothing of one from before', async () => {
  history.replaceState(null, '', '/auth?code=once')
  serve(() => json({ token: 'T1' }))
  await session.start()
  expect(session.signedInAt()).toBeLessThanOrEqual(performance.now())
  session.end()
  session = createSession()
  await session.start()
  expect([session.state().status, session.signedInAt()]).toEqual(['signed-in', undefined])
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
