// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartsAnswer, PublishedAnswer, SetupWorks } from '../../src/serve/api-types.js'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { strings } from '../../web/locale-parts/strings.js'
import { fakeRuns, type FakeRuns } from './fake-runs.js'

// The glossary, the memory and the rules in the settings: how each stands, and
// the ways to them that the setup leaves out.

type Parts = NonNullable<PartsAnswer['parts']>
const TURKISH = { id: 'tr', wp: 'tr_TR', name: 'Turkish' }
const GERMAN = { id: 'de', wp: 'de_DE', name: 'German' }

let server: FakeRuns
let parts: Parts
let locale: typeof TURKISH | undefined
let works: SetupWorks
let published: PublishedAnswer

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
  locale = TURKISH
  parts = { glossary: { state: 'here', count: 513 }, memory: { state: 'here', count: 69_302 }, rules: { state: 'here' } }
  works = {}
  published = { answered: true, rules: 'maintained', maintainers: [], memory: { strings: 69_302, projects: 66, bytes: 9, builtAt: '2026-10-15T00:00:00Z' } }
  server.on('GET /api/settings', () => ({}))
  server.on('GET /api/locales', () => ({ locales: [TURKISH, GERMAN], recent: [], ...(locale === undefined ? {} : { current: locale.id }) }))
  server.on('GET /api/setup/parts', () => (locale === undefined ? {} : { locale, parts }))
  server.on('GET /api/setup/works', () => works)
  server.on('GET /api/setup/published', () => published)
  server.on('POST /api/setup/skip', () => ({}))
  server.on('POST /api/setup/cancel', () => works)
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open() {
  history.replaceState(null, '', '/settings?tab=locale')
  await session.start()
  render(<App />)
  await act(async () => {})
}
const main = () => screen.getByRole('main')
const text = () => main().textContent!.replace(/\s+/g, ' ')
const says = (words: string) => waitFor(() => expect(text()).toContain(words))
const panel = (name: string) => screen.findByRole('region', { name })
const said = (route: string) => server.to(route).map(({ body }) => JSON.parse(String(body)) as unknown)
const change = async (work: SetupWorks, now: Partial<Parts> = {}) => {
  works = { ...works, ...work }
  parts = { ...parts, ...now }
  await act(async () => server.tell('setup'))
}
async function choose(inPanel: string, file: File): Promise<void> {
  const input = (await panel(inPanel)).querySelector('input[type="file"]') as HTMLInputElement
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  fireEvent.change(input)
}
/** The server begins the work that the page asks for. */
const begins = (route: string, work: (sent: Record<string, unknown>) => SetupWorks) =>
  server.on(route, ({ sent }) => {
    works = { ...works, ...work(sent as Record<string, unknown>) }
    server.tell('setup')
    return works
  })

it('has nothing of these while there is no locale', async () => {
  locale = undefined
  await open()
  await screen.findByRole('combobox')
  expect(screen.queryByRole('region', { name: strings.names.glossary })).toBeNull()
})

it('says how each part stands, and what choosing another locale does', async () => {
  await open()
  await says('513 terms')
  expect(text()).toContain('69,302 strings')
  expect(text()).toContain(strings.gets)
})

it('tells when another locale brings its own along', async () => {
  server.on('PUT /api/locale', () => {
    locale = GERMAN
    parts = { glossary: { state: 'running' }, memory: { state: 'none' }, rules: { state: 'running' } }
    server.tell('settings')
    return { locales: [TURKISH, GERMAN], recent: ['de'], current: 'de', getting: ['glossary', 'rules'] }
  })
  await open()
  const field = await screen.findByRole('combobox')
  act(() => field.focus())
  fireEvent.change(field, { target: { value: 'German' } })
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1))
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  fireEvent.keyDown(field, { key: 'Enter' })
  await waitFor(() => expect(document.body.textContent).toContain('Saved. The glossary and the rules for German are being fetched.'))
  await says(strings.partsOf('German'))
})

describe('the glossary', () => {
  const NAME = strings.names.glossary

  it('is fetched again on purpose, and says what was replaced by it', async () => {
    begins('POST /api/setup/glossary', ({ from }) => ({ glossary: { startedAt: 1, state: 'running', locale: 'tr', from: from as 'wporg' } }))
    await open()
    fireEvent.click(within(await panel(NAME)).getByRole('button', { name: strings.getAgain }))
    await waitFor(() => expect(said('POST /api/setup/glossary')).toEqual([{ from: 'wporg' }]))
    await change({ glossary: { startedAt: 1, state: 'done', locale: 'tr', from: 'wporg', terms: 1234, removed: [{ term: '<b>cart</b>', mine: 'araba', theirs: ['sepet'] }] } })
    await says(strings.gotGlossary(1234))
    // A term is a text that other people wrote.
    expect(text()).toContain('<b>cart</b>')
  })

  it('comes from a file, which is sent first and named by its id', async () => {
    begins('POST /api/setup/glossary', () => ({ glossary: { startedAt: 1, state: 'running', locale: 'tr', from: 'file' } }))
    await open()
    await choose(NAME, new File(['en,tr'], 'terms.csv'))
    await says(strings.readingFile)
    expect(said('POST /api/setup/glossary')).toEqual([{ from: 'file', fileId: 'id-of-terms.csv' }])
    // Marked, so that the server may remove it when it is refused.
    expect(server.to('POST /api/files')[0]!.path).toBe('/api/files?name=terms.csv&for=setup')
    fireEvent.click(screen.getByRole('button', { name: strings.stop }))
    await waitFor(() => expect(said('POST /api/setup/cancel')).toEqual([{ work: 'glossary' }]))
  })

  it('says why a file was not taken, also where there is a glossary', async () => {
    works = { glossary: { startedAt: 1, state: 'failed', locale: 'tr', from: 'file', problem: 'other-locale' } }
    await open()
    await says(strings.problems['other-locale'])
  })

  it('has a way on for a locale that has none', async () => {
    parts = { ...parts, glossary: { state: 'none' } }
    works = { glossary: { startedAt: 1, state: 'failed', locale: 'tr', from: 'wporg', problem: 'nothing-there' } }
    await open()
    await says(strings.noGlossaryThere('Turkish'))
    expect(within(main()).getByRole('link', { name: strings.writeTerms }).getAttribute('href')).toBe('/glossary?write=1')
    // Which is no failure.
    expect(text()).not.toContain(strings.failed.glossary)
  })

  it('says nothing of how it went for another locale, and why the server refuses', async () => {
    works = { glossary: { startedAt: 1, state: 'done', locale: 'de', from: 'file', terms: 5, removed: [] } }
    server.refuse('POST /api/setup/glossary', 409, 'A run is going.')
    await open()
    fireEvent.click(within(await panel(NAME)).getByRole('button', { name: strings.getAgain }))
    await says('A run is going.')
    expect(text()).not.toContain(strings.gotGlossary(5))
  })
})

// The server refuses a file beside a download, and the person has not begun
// that: the setup has.
it.each<[string, Partial<Parts>]>([
  ['goes on', { memory: { state: 'running' } }],
  ['waits for its turn', { glossary: { state: 'waiting' } }],
])('takes no file while a download %s, and says so', async (_what, now) => {
  parts = { ...parts, ...now }
  await open()
  for (const name of [strings.names.glossary, strings.names.memory]) {
    const inside = within(await panel(name))
    expect(inside.getByText(strings.busy)).toBeDefined()
    expect(inside.getByRole('button', { name: strings.chooseFile }).hasAttribute('data-disabled')).toBe(true)
  }
})

describe('the memory', () => {
  const NAME = strings.names.memory

  it('gets what is new, and comes from a file', async () => {
    begins('POST /api/setup/memory', ({ from }) => ({ memory: { startedAt: 1, state: 'running', locale: 'tr', from: from as 'file' } }))
    await open()
    fireEvent.click(within(await panel(NAME)).getByRole('button', { name: strings.getNew }))
    await waitFor(() => expect(said('POST /api/setup/memory')).toEqual([{ from: 'published' }]))
    await change({ memory: { startedAt: 1, state: 'done', locale: 'tr', from: 'published', strings: 69_302, added: 0 } })
    await says(strings.gotMemory(69_302, 0))
    await choose(NAME, new File(['x'], 'mine.po'))
    await waitFor(() => expect(said('POST /api/setup/memory').at(-1)).toEqual({ from: 'file', fileId: 'id-of-mine.po' }))
    // Nobody was asked what there is, for a memory that is here.
    expect(server.to('GET /api/setup/published')).toEqual([])
  })

  it.each(['missing', 'failed'] as const)('can be done without when it is %s, knowing what it would be', async (state) => {
    parts = { ...parts, memory: state === 'failed' ? { state, problem: 'no-answer' } : { state } }
    await open()
    await says('69,302 strings of 66 projects')
    fireEvent.click(within(await panel(NAME)).getByRole('button', { name: strings.doWithout }))
    await waitFor(() => expect(said('POST /api/setup/skip')).toEqual([{ step: 'memory' }]))
  })

  it('says no more than the list does when nobody has answered', async () => {
    published = { answered: false }
    parts = { ...parts, memory: { state: 'failed', problem: 'no-answer' } }
    await open()
    await says(strings.problems['no-answer'])
    expect(text().split(strings.problems['no-answer'])).toHaveLength(2)
  })
})

describe('the rules', () => {
  const NAME = strings.names.rules

  it('of which there is only a draft are taken on purpose, with the names of who looks after them', async () => {
    parts = { ...parts, rules: { state: 'none', hasDraft: true } }
    published = { answered: true, rules: 'draft', maintainers: ['somebody'] }
    begins('POST /api/setup/rules', () => ({ rules: { startedAt: 1, state: 'running', locale: 'tr' } }))
    await open()
    await says(strings.rules.draft('Turkish'))
    await says('Looked after by somebody')
    fireEvent.click(within(await panel(NAME)).getByRole('button', { name: strings.useDraft }))
    await waitFor(() => expect(server.to('POST /api/setup/rules')).toHaveLength(1))
  })

  it('are not missed where there are none', async () => {
    parts = { ...parts, rules: { state: 'none' } }
    await open()
    await says(strings.rules.none('Turkish'))
    expect(within(await panel(NAME)).queryByRole('button')).toBeNull()
  })
})
