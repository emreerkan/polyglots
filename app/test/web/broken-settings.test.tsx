// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResetAnswer, Settings } from '../../src/serve/api-types.js'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { fakeRuns, type FakeRuns } from './fake-runs.js'
import { json } from './helpers.js'

const PROBLEM = 'The file with your settings has a mistake in it: /home/me/.config/polyglots/config.json'
const COPY = '/home/me/.config/polyglots/config-broken-2026-12-29.json'
const SETTINGS: Settings = {
  reviewProvider: 'claude', claudeModel: '', antigravityModel: '', codexModel: '', codexEffort: '', efforts: [], defaultDraftEngine: 'deepl', batchSize: 100, consistencyTtlDays: 30, wporgUsername: '',
  usageStats: false, problemReports: 'ask', updateCheck: true, autoSyncGlossary: false, debug: false, startAtSignIn: false, keys: { DEEPL_API_KEY: { state: 'missing' }, OPENAI_API_KEY: { state: 'missing' } },
}
let server: FakeRuns
let answer: () => ResetAnswer | Response

/** The server once the file is as it should be, with the locale lost or as somebody has put it back. */
function repair(locale?: string): void {
  const { problem: _problem, hasBrokenSettings: _broken, locale: _locale, ...info } = server.info
  server.info = { ...info, ...(locale === undefined ? {} : { locale }) }
}

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
  const { locale: _none, ...info } = server.info
  server.info = { ...info, problem: PROBLEM, hasBrokenSettings: true, setup: { steps: { locale: 'missing', provider: 'done', keys: 'missing', glossary: 'missing', memory: 'missing', rules: 'missing' }, done: 1, total: 6 } }
  answer = () => {
    repair()
    server.tell('settings')
    return { state: 'reset', copy: COPY }
  }
  server.on('POST /api/settings/reset', () => answer())
  server.on('GET /api/setup', () => ({
    setup: server.info.setup, glossaryTerms: 0, memoryStrings: 0, hasRules: false, draftEngine: 'deepl', keys: { deepl: false, openai: false }, replies: { user: false, template: false }, usageAnswered: false,
    ...(server.info.problem === undefined ? {} : { problem: server.info.problem, hasBrokenSettings: server.info.hasBrokenSettings }),
  }))
  server.on('GET /api/settings', () => (server.info.hasBrokenSettings ? json({ message: PROBLEM }, 409) : SETTINGS))
  server.on('GET /api/locales', () => ({ locales: [], recent: [] }))
  for (const path of ['/api/setup/parts', '/api/setup/works']) server.on(`GET ${path}`, () => ({}))
  server.on('GET /api/settings/about', () => ({ version: '1.16.0', settingsFolder: '/home/me/.config/polyglots', dataFolder: '/home/me/.local/share/polyglots' }))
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
const button = () => within(main()).findByRole('button', { name: 'Reset the settings' })
const asked = () => server.to('POST /api/settings/reset')
async function press() {
  fireEvent.click(await button())
  const question = await screen.findByRole('alertdialog', { name: 'Reset the settings?' })
  fireEvent.click(within(question).getByRole('button', { name: 'Reset the settings' }))
}

describe.each(['/', '/review', '/translate', '/fetch', '/setup/locale', '/settings', '/settings?tab=ai'])('with settings that cannot be read, on %s', (path) => {
  it('names the file once, and asks before it resets anything', async () => {
    await open(path)
    fireEvent.click(await button())
    expect(main().textContent!.split(PROBLEM)).toHaveLength(2)
    const question = await screen.findByRole('alertdialog')
    // What is lost, and what stays.
    for (const words of ['your locale', 'the review AI and its model', 'API keys', 'glossary', 'translation memory', 'locale rules', 'reply templates', 'history of your runs', 'when you sign in to the computer', 'The terminal app opens its setup again']) expect(question.textContent).toContain(words)
    fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(asked()).toEqual([])
  })

  it('says what the old file is called now, though the page has changed under it, and goes on to the setup', async () => {
    await open(path)
    await press()
    const said = await screen.findByRole('dialog', { name: 'The settings are reset' })
    expect(said.textContent).toContain(COPY)
    expect(asked().map(({ body }) => body)).toEqual(['{}'])
    fireEvent.click(within(said).getByRole('button', { name: 'Set up polyglots' }))
    await waitFor(() => expect(location.pathname).toBe('/setup/locale'))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(main().textContent).not.toContain(PROBLEM))
  })
})

// The locale can well be in the file, and no setup could save another.
it.each(['/', '/review', '/translate', '/fetch', '/setup/locale', '/setup/ai', '/setup/drafts', '/setup/replies', '/setup/done'])('says nothing of a missing locale or setup beside it, on %s', async (path) => {
  server.on('GET /api/setup/reviewers', () => ({ chosen: 'claude', reviewers: [] }))
  await open(path)
  await button()
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(main().textContent).not.toMatch(/No locale yet|Choose your locale|not complete|Still missing|cannot start yet|Set polyglots up first/)
  expect(within(main()).queryByRole('link', { name: /^(Set up|Choose a locale|Set it up)$/ })).toBeNull()
  expect(within(main()).queryByRole('button', { name: 'Use this locale' })).toBeNull()
})

it.each(['/translate', '/fetch'])('does not ask who translates, which nobody can answer then, on %s', async (path) => {
  server.on('GET /api/draft-engines', () => json({ message: PROBLEM }, 500))
  await open(path)
  await button()
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(main().textContent!.split(PROBLEM)).toHaveLength(2)
  expect(within(main()).queryByRole('button', { name: 'Try again' })).toBeNull()
})

it('says it when the file was a link', async () => {
  answer = () => (repair(), { state: 'reset', copy: COPY, wasLink: true })
  await open('/')
  await press()
  expect((await screen.findByRole('dialog')).textContent).toContain('was a link to another file')
})

it('says it when the file could be read again, and shows the page as it is now', async () => {
  answer = () => (repair('tr'), { state: 'readable' })
  await open('/')
  await press()
  await screen.findByText('Your settings can be read, so nothing was reset.')
  await waitFor(() => expect(main().textContent).not.toContain(PROBLEM))
  expect(location.pathname).toBe('/')
})

it('shows why it was refused, and leaves the button', async () => {
  answer = () => json({ message: 'A run is going, and it reads the settings too.' }, 409)
  await open('/')
  await press()
  await waitFor(() => expect(main().textContent).toContain('A run is going, and it reads the settings too.'))
  expect(await button()).toBeDefined()
})

it('looks again for a person who has repaired the file by hand', async () => {
  await open('/settings')
  await button()
  repair('tr')
  fireEvent.click(within(main()).getByRole('button', { name: 'Check again' }))
  await waitFor(() => expect(main().textContent).not.toContain(PROBLEM))
  expect(within(main()).getAllByRole('tab').length).toBeGreaterThan(1)
  expect(asked()).toEqual([])
})

it('says it when the file is still broken after another look', async () => {
  await open('/')
  await button()
  fireEvent.click(within(main()).getByRole('button', { name: 'Check again' }))
  await screen.findByText('The file still cannot be read.')
  expect(await button()).toBeDefined()
})

it('shows a refusal that has taken the broken file away too', async () => {
  answer = () => (repair(), json({ message: `It is now called ${COPY}` }, 500))
  await open('/')
  await press()
  act(() => server.tell('settings'))
  await waitFor(() => expect(main().textContent).not.toContain(PROBLEM))
  expect(main().textContent).toContain(`It is now called ${COPY}`)
})

it('has the button in another window go away when one has reset them', async () => {
  await open('/')
  await button()
  repair()
  act(() => server.tell('settings'))
  await waitFor(() => expect(main().textContent).not.toContain(PROBLEM))
})

it('offers no reset for what it would not help', async () => {
  delete server.info.hasBrokenSettings
  server.info.problem = 'The file with your API keys cannot be read.'
  await open('/')
  await waitFor(() => expect(main().textContent).toContain('API keys cannot be read'))
  expect(within(main()).queryByRole('button', { name: 'Reset the settings' })).toBeNull()
})
