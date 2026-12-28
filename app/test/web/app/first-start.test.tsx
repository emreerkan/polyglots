// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SystemInfo } from '../../../src/serve/api-types.js'
import { App } from '../../../web/app/App.js'
import { session, TOKEN_KEY } from '../../../web/lib/session.js'
import { json } from '../helpers.js'
import { fakeRuns, type FakeRuns } from '../fake-runs.js'

let server: FakeRuns
let nothingYet: SystemInfo

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
  const { locale: _none, ...info } = server.info
  // As on a new computer that has Claude, which is found and not set up.
  nothingYet = { ...info, setup: { steps: { locale: 'missing', provider: 'done', keys: 'missing', glossary: 'missing', memory: 'missing', rules: 'missing' }, done: 1, total: 6 } }
  server.info = nothingYet
  server.on('GET /api/setup', () => ({ setup: server.info.setup, glossaryTerms: 0, memoryStrings: 0, hasRules: false, draftEngine: 'deepl', keys: { deepl: false, openai: false }, usageAnswered: false }))
  server.on('GET /api/locales', () => ({ locales: [], recent: [] }))
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(path = '/') {
  history.replaceState(null, '', path)
  await session.start()
  render(<App />)
  await act(async () => {})
}
const at = (path: string) => waitFor(() => expect(location.pathname).toBe(path))
const goHome = () => fireEvent.click(within(screen.getByRole('navigation')).getByRole('link', { name: 'Home' }))
/** Long enough for an answer to have led elsewhere. */
async function stays(path: string) {
  await waitFor(() => expect(server.to('GET /api/system/info').length).toBeGreaterThan(0))
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(location.pathname).toBe(path)
}

it('opens the setup at the first start, once, and in the place of Home in the history', async () => {
  const before = history.length
  await open()
  await at('/setup/locale')
  expect(history.length).toBe(before)
  goHome()
  await stays('/')
  expect(screen.getByRole('main').textContent).toContain('Set polyglots up first')
  // Nor in the next window.
  cleanup()
  await open()
  await stays('/')
})

it('does not open it again for a person who has opened and left it by themselves', async () => {
  await open('/setup/glossary')
  goHome()
  await stays('/')
  cleanup()
  await open()
  await stays('/')
})

it.each(['/settings', '/review', '/nothing'])('leaves whoever asked for %s there, and at Home after it', async (path) => {
  await open(path)
  await stays(path)
  goHome()
  await stays('/')
})

it.each<[string, () => void]>([
  ['has been to its end', () => (server.info = { ...nothingYet, setup: { ...nothingYet.setup, finished: true } })],
  ['has a locale', () => (server.info = { ...nothingYet, locale: 'tr', setup: { ...nothingYet.setup, steps: { ...nothingYet.setup.steps, locale: 'done' } } })],
  // Everything seems to be missing then, and Home says what is wrong.
  ['has settings that cannot be read', () => (server.info = { ...nothingYet, problem: 'The file with your settings has a mistake in it: /c.json' })],
])('does not open it for a person who %s', async (_who, set) => {
  set()
  await open()
  await stays('/')
})

it('waits for the sign-in, and does not begin anew after another one', async () => {
  localStorage.removeItem(TOKEN_KEY)
  server.on('POST /api/session/request', () => ({ opened: true, number: '482913', server: 'S1' }))
  server.on('POST /api/session/claim', () => json({ pending: true, server: 'S1' }, 202))
  await open()
  expect(location.pathname).toBe('/')
  await act(async () => {
    localStorage.setItem(TOKEN_KEY, 'T2')
    window.dispatchEvent(Object.assign(new Event('storage'), { key: TOKEN_KEY, newValue: 'T2' }))
  })
  await at('/setup/locale')
  goHome()
  await stays('/')
  const { token } = session.state() as { token: string }
  await act(async () => session.refused(token))
  await waitFor(() => expect(screen.queryByRole('navigation')).toBeNull())
  await act(async () => {
    localStorage.setItem(TOKEN_KEY, 'T3')
    window.dispatchEvent(Object.assign(new Event('storage'), { key: TOKEN_KEY, newValue: 'T3' }))
  })
  await waitFor(() => expect(screen.queryByRole('navigation')).not.toBeNull())
  await stays('/')
})
