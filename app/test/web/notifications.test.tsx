// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { SEEN_KEY } from '../../web/runs/notifications.js'
import { fakeRuns, type FakeRuns } from './fake-runs.js'
import { otherTabStores } from './helpers.js'

// The notification of the system when a run has ended and nobody looks.

const ASK = 'Notify me when it ends'
let server: FakeRuns
let inFront: boolean
let shown: FakeNotification[]
let answer: NotificationPermission

class FakeNotification {
  static permission: NotificationPermission = 'default'
  static requestPermission = vi.fn(async () => (FakeNotification.permission = answer))
  onclick: (() => void) | null = null
  close = vi.fn()
  constructor(readonly title: string, readonly options: NotificationOptions) {
    shown.push(this)
  }
}

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
  shown = []
  inFront = false
  answer = 'granted'
  FakeNotification.permission = 'default'
  FakeNotification.requestPermission.mockClear()
  vi.stubGlobal('Notification', FakeNotification)
  vi.spyOn(document, 'hasFocus').mockImplementation(() => inFront)
  server.put({ id: 'a', title: 'woo-tr.po' }, [{ type: 'start', file: '/f/woo-tr.po', total: 1, reviewable: 1 }])
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(path = '/settings') {
  history.replaceState(null, '', path)
  await session.start()
  render(<App />)
  await act(async () => {})
}
const lists = () => server.to('GET /api/runs').length
/** The page is there and knows which runs go on. */
async function openAllowed(path?: string) {
  FakeNotification.permission = 'granted'
  await open(path)
  await waitFor(() => expect(lists()).toBeGreaterThan(0))
  await act(async () => {})
}
const end = (id: string, patch: Parameters<FakeRuns['change']>[1] = {}) => act(async () => server.change(id, { state: 'done', endedAt: 5, ...patch }))
/** Longer than a window waits for another one that is in front. */
const later = () => act(() => new Promise((resolve) => setTimeout(resolve, 1300)))
const texts = () => shown.map(({ title, options }) => [title, options.body])

describe('the permission', () => {
  it('is asked for by a press on the button of a run, and by nothing else', async () => {
    await open('/review/a')
    const button = await screen.findByRole('button', { name: ASK })
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('button', { name: ASK })).toBeNull())
    await screen.findByText(/when a run ends/)
    // It works from here on, with no other start of the page.
    await waitFor(() => expect(lists()).toBeGreaterThan(0))
    await act(async () => {})
    await end('a')
    await waitFor(() => expect(shown).toHaveLength(1), { timeout: 3000 })
  })

  it('is not spoken of once it was refused', async () => {
    answer = 'denied'
    await open('/review/a')
    fireEvent.click(await screen.findByRole('button', { name: ASK }))
    await waitFor(() => expect(screen.queryByRole('button', { name: ASK })).toBeNull())
    expect(screen.queryByText(/when a run ends/)).toBeNull()
    await end('a')
    await later()
    expect(shown).toEqual([])
  })

  it('has no button in a browser without notifications', async () => {
    vi.stubGlobal('Notification', undefined)
    await open('/review/a')
    await screen.findByRole('button', { name: 'Pause' })
    expect(screen.queryByRole('button', { name: ASK })).toBeNull()
  })

  it('is seen when it was given in another window', async () => {
    await open('/review/a')
    await screen.findByRole('button', { name: ASK })
    FakeNotification.permission = 'granted'
    act(() => void window.dispatchEvent(new Event('focus')))
    expect(screen.queryByRole('button', { name: ASK })).toBeNull()
  })
})

describe('the notification', () => {
  it('comes once for each run that ends, whichever screen is open, with its file and how it ended', async () => {
    server.put({ id: 'b', kind: 'translate', title: 'b.po' })
    server.put({ id: 'before', title: 'before.po', state: 'done', endedAt: 1 })
    await openAllowed()
    await end('a')
    await end('b', { state: 'failed', reason: 'The string “Cart” could not be read.' })
    await waitFor(() => expect(shown).toHaveLength(2), { timeout: 3000 })
    act(() => server.tell('jobs'))
    await later()
    expect(texts()).toEqual([['Review finished', 'woo-tr.po'], ['Translation failed', 'b.po\nOpen it to see why.']])
    // One in the place of the other, when several windows are open.
    expect(shown[0]!.options.tag).toContain('a')
  })

  it('comes once for each of several that end together while Home follows them all', async () => {
    const ids = ['b', 'c', 'd', 'e']
    for (const id of ids) server.put({ id, title: `${id}.po` })
    await openAllowed('/')
    await act(async () => ids.forEach((id) => server.change(id, { state: 'done', endedAt: 5 })))
    await later()
    await later()
    expect(texts().map(([, body]) => body).sort()).toEqual(ids.map((id) => `${id}.po`))
  })

  it('comes for a run that began and ended between two looks', async () => {
    await openAllowed()
    server.put({ id: 'quick', title: 'quick.po', state: 'done', endedAt: 5 })
    act(() => server.tell('jobs'))
    await waitFor(() => expect(texts()).toEqual([['Review finished', 'quick.po']]), { timeout: 3000 })
  })

  it('leads to the run', async () => {
    await openAllowed()
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => {})
    await end('a', { state: 'stopped' })
    await waitFor(() => expect(texts()).toEqual([['Review stopped', 'woo-tr.po']]), { timeout: 3000 })
    act(() => shown[0]!.onclick!())
    expect(location.pathname).toBe('/review/a')
    expect(focus).toHaveBeenCalled()
    expect(shown[0]!.close).toHaveBeenCalled()
  })

  it('does not come while the page is in front, which another window then knows', async () => {
    inFront = true
    await openAllowed()
    await end('a')
    await waitFor(() => expect(localStorage.getItem(SEEN_KEY)).toBe('a'))
    await later()
    expect(shown).toEqual([])
  })

  it('does not come when another window of polyglots is in front', async () => {
    await openAllowed()
    await end('a')
    act(() => otherTabStores(SEEN_KEY, 'a'))
    await later()
    expect(shown).toEqual([])
  })

  it('that the browser refuses to show breaks nothing', async () => {
    await openAllowed()
    vi.stubGlobal('Notification', Object.assign(function () { throw new TypeError('Illegal constructor') }, { permission: 'granted' }))
    await end('a')
    await later()
    expect(screen.getByRole('main').textContent).not.toContain('stopped working')
  })
})
