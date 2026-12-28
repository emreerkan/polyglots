// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GlossaryStatus, StatsStatus } from '../../src/serve/api-types.js'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { fakeRuns, type FakeRuns } from './fake-runs.js'
import { keepFramesEmpty } from './helpers.js'

// The two screens around a document in a frame: when there is one, for which
// locale, and what stands there while there is nothing for it to show. The
// documents themselves are in test/embed/.

const TURKISH = { id: 'tr', wp: 'tr_TR', name: 'Turkish' }
const GERMAN = { id: 'de', wp: 'de_DE', name: 'German' }
let server: FakeRuns
let stats: StatsStatus
let glossary: GlossaryStatus

beforeEach(() => {
  keepFramesEmpty()
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
  stats = { locale: TURKISH, hasRuns: true }
  glossary = { locale: TURKISH, hasTerms: true, isComing: false }
  server.on('GET /api/stats/status', () => stats)
  server.on('GET /api/glossary/status', () => glossary)
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(path: string) {
  history.replaceState(null, '', path)
  await session.start()
  render(<App />)
  await act(async () => {})
}
const main = () => screen.getByRole('main')
const text = () => main().textContent!.replace(/\s+/g, ' ')
const frame = () => main().querySelector('iframe')
const link = (name: string) => within(main()).getByRole('link', { name })
const tell = (kind: 'jobs' | 'setup' | 'settings') => act(async () => server.tell(kind))

describe('the statistics', () => {
  it('stand in their frame, for the locale of the sidebar', async () => {
    await open('/stats')
    await waitFor(() => expect(frame()?.getAttribute('src')).toBe('/embed/stats/'))
    expect(frame()!.title).toBe('Statistics')
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe('Statistics')
    expect(text()).toContain('Your runs for Turkish')
  })

  it('begin anew with another locale, and only then', async () => {
    await open('/stats')
    await waitFor(() => expect(frame()).not.toBeNull())
    const before = frame()
    await tell('jobs')
    await tell('settings')
    expect(frame()).toBe(before)
    stats = { locale: GERMAN, hasRuns: true }
    await tell('settings')
    await waitFor(() => expect(text()).toContain('Your runs for German'))
    expect(frame()).not.toBe(before)
  })

  it('say that there is no run yet, lead to a review, and come with the first one', async () => {
    stats = { locale: TURKISH, hasRuns: false }
    await open('/stats')
    await waitFor(() => expect(text()).toContain('No finished runs yet'))
    expect(text()).toContain('Turkish')
    expect(frame()).toBeNull()
    expect(within(main()).getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(link('Review a file').getAttribute('href')).toBe('/review')
    stats = { locale: TURKISH, hasRuns: true }
    await tell('jobs')
    await waitFor(() => expect(frame()).not.toBeNull())
  })

  it('are those of every locale while none is chosen', async () => {
    stats = { hasRuns: true }
    await open('/stats')
    await waitFor(() => expect(frame()).not.toBeNull())
    expect(text()).toContain('Your runs for every locale')
  })
})

describe('the glossary', () => {
  it('stands in a frame that fills the window, for the locale of the sidebar', async () => {
    await open('/glossary')
    await waitFor(() => expect(frame()?.getAttribute('src')).toBe('/embed/glossary/'))
    expect(frame()!.className).toContain('ui-embedded-filling')
    expect(text()).toContain('Turkish')
  })

  it('begins anew with another locale, and not when it was saved or fetched again', async () => {
    await open('/glossary')
    await waitFor(() => expect(frame()).not.toBeNull())
    const before = frame()
    glossary = { ...glossary, isComing: true }
    await tell('setup')
    glossary = { ...glossary, isComing: false }
    await tell('setup')
    expect(frame()).toBe(before)
    glossary = { ...glossary, locale: GERMAN }
    await tell('settings')
    await waitFor(() => expect(text()).toContain('German'))
    expect(frame()).not.toBe(before)
  })

  it('says that there is none, with the ways to one: the settings, and the first term by hand', async () => {
    glossary = { ...glossary, hasTerms: false }
    await open('/glossary')
    await waitFor(() => expect(text()).toContain('No glossary for Turkish yet'))
    expect(frame()).toBeNull()
    expect(link('Get a glossary').getAttribute('href')).toBe('/settings?tab=locale')
    fireEvent.click(link('Write the first term'))
    await waitFor(() => expect(frame()).not.toBeNull())
    // The first save tells that there are terms now. What the person writes in stays.
    const before = frame()
    glossary = { ...glossary, hasTerms: true }
    await tell('setup')
    expect(frame()).toBe(before)
  })

  it('waits for one that is on its way, and shows it when it is there', async () => {
    glossary = { ...glossary, hasTerms: false, isComing: true }
    await open('/glossary')
    await waitFor(() => expect(within(main()).getByRole('progressbar', { name: /The glossary for Turkish is on its way/ })).toBeDefined())
    expect(frame()).toBeNull()
    glossary = { ...glossary, hasTerms: true, isComing: false }
    await tell('setup')
    await waitFor(() => expect(frame()).not.toBeNull())
  })

  it('asks for a locale first', async () => {
    glossary = { hasTerms: false, isComing: false }
    await open('/glossary')
    await waitFor(() => expect(text()).toContain('No locale yet'))
    expect(link('Choose your locale').getAttribute('href')).toBe('/setup')
    expect(frame()).toBeNull()
  })
})

// Pressed in a frame, a letter comes as a message of it.
it.each([['s', '/glossary', '/stats'], ['g', '/stats', '/glossary']])('goes on with the letter %s that is pressed in the frame of %s', async (key, from, to) => {
  await open(from)
  await waitFor(() => expect(frame()).not.toBeNull())
  const says = (data: unknown) => act(async () => void window.dispatchEvent(Object.assign(new Event('message'), { data, source: frame()!.contentWindow, origin: location.origin })))
  await says({ polyglots: 'key', key })
  expect(location.pathname).toBe(to)
  await waitFor(() => expect(frame()).not.toBeNull())
  await says({ polyglots: 'key', key: '?' })
  expect(screen.getByRole('dialog', { name: 'Keys' })).toBeDefined()
})
