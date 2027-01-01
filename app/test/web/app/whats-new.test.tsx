// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WhatsNewAnswer } from '../../../src/serve/api-types.js'
import { App } from '../../../web/app/App.js'
import { SEEN_KEY } from '../../../web/app/whats-new.js'
import { session, TOKEN_KEY } from '../../../web/lib/session.js'
import { fakeRuns, type FakeRuns } from '../fake-runs.js'
import { otherTabStores } from '../helpers.js'

let server: FakeRuns
let news: WhatsNewAnswer['news']

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
  news = [{ version: '1.16.0', items: ['One window for everything', 'Runs go on when it is closed'] }]
  server.on('GET /api/system/whats-new', ({ query }) => ({ news: query.get('seen') === '1.16.0' ? [] : news, seen: '1.16.0', releases: 'https://github.com/x/releases' }))
})
afterEach(() => {
  cleanup()
  session.end()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(path = '/') {
  history.replaceState(null, '', path)
  await session.start()
  render(<App />)
  await act(async () => {})
}
const text = () => screen.getByRole('main').textContent!
const close = () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))

it('is told on whatever screen the person is, until it is closed, and then never again', async () => {
  localStorage.setItem(SEEN_KEY, '1.15.0')
  await open('/settings')
  await screen.findByText("Updated to 1.16.0: what's new")
  expect(server.to('GET /api/system/whats-new')[0]!.path).toBe('/api/system/whats-new?seen=1.15.0')
  // Each line by itself.
  for (const item of news[0]!.items) expect(screen.getByText(item).tagName).toBe('P')
  expect(screen.queryByRole('link', { name: /every release/ })).toBeNull()
  // Not read yet, so another start has it still.
  expect(localStorage.getItem(SEEN_KEY)).toBe('1.15.0')
  close()
  await waitFor(() => expect(text()).not.toMatch(/what's new/i))
  expect(localStorage.getItem(SEEN_KEY)).toBe('1.16.0')
  cleanup()
  await open()
  await waitFor(() => expect(server.to('GET /api/system/whats-new').at(-1)!.path).toContain('seen=1.16.0'))
  expect(text()).not.toMatch(/what's new/i)
})

it('remembers the version at once when there is nothing to tell', async () => {
  news = []
  await open()
  await waitFor(() => expect(localStorage.getItem(SEEN_KEY)).toBe('1.16.0'))
  expect(server.to('GET /api/system/whats-new')[0]!.path).toBe('/api/system/whats-new')
  expect(text()).not.toMatch(/what's new/i)
})

it('has the three newest lines of several versions, and leads to the rest', async () => {
  news = [{ version: '1.16.0', items: ['a', 'b'] }, { version: '1.15.0', items: ['c', 'd'] }, { version: '1.14.0', items: ['e'] }]
  await open()
  await screen.findByText("Updated to 1.16.0: what's new")
  expect(['1.16.0: a', '1.16.0: b', '1.15.0: c'].every((line) => screen.queryByText(line) !== null)).toBe(true)
  expect(text()).not.toContain('1.15.0: d')
  expect(screen.getByText('And 2 more.')).toBeDefined()
  expect(screen.getByRole('link', { name: /Notes of every release/ }).getAttribute('href')).toBe('https://github.com/x/releases')
})

it('goes when another window has closed it', async () => {
  await open()
  await screen.findByText("Updated to 1.16.0: what's new")
  act(() => otherTabStores(SEEN_KEY, '1.16.0'))
  await waitFor(() => expect(text()).not.toMatch(/what's new/i))
})

it('stays closed in a browser that keeps nothing', async () => {
  await open()
  await screen.findByText("Updated to 1.16.0: what's new")
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('refused')
  })
  close()
  await waitFor(() => expect(text()).not.toMatch(/what's new/i))
})

it('says nothing when the server cannot answer', async () => {
  server.refuse('GET /api/system/whats-new', 500, 'No.')
  await open()
  await waitFor(() => expect(server.to('GET /api/system/whats-new')).not.toHaveLength(0))
  expect(text()).not.toContain('No.')
  expect(localStorage.getItem(SEEN_KEY)).toBeNull()
})

// The two came one after the other, in one colour and with one number, and the
// second was nearly closed for the first.
it('does not look like the notice of a version that is out', async () => {
  server.on('GET /api/system/version', () => ({ version: '1.16.0' }))
  server.on('GET /api/system/update', () => ({ latest: '1.17.0', page: 'https://ada.tools/' }))
  await open()
  const box = async (words: string) => (await screen.findByText(words)).closest('.ui-callout')!
  const isDone = await box("Updated to 1.16.0: what's new")
  const isOut = await box('polyglots 1.17.0 is out')
  expect(isDone.className).toContain('ui-tone-success')
  expect(isOut.className).not.toContain('ui-tone-success')
  expect(isDone.querySelector('svg')!.innerHTML).not.toBe(isOut.querySelector('svg')!.innerHTML)
})

it('names the version of each line when the running one brought none itself', async () => {
  news = [{ version: '1.15.0', items: ['a'] }]
  await open()
  await screen.findByText("Updated to 1.16.0: what's new")
  expect(screen.getByText('1.15.0: a')).toBeDefined()
})
