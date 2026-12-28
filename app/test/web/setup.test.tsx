// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalesAnswer, PartsAnswer, ReviewersAnswer, Settings, SetupAnswer, SetupProblem, SetupWorks, TemplateList } from '../../src/serve/api-types.js'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { strings as words } from '../../web/locale-parts/strings.js'
import { strings } from '../../web/screens/setup/strings.js'
import { fakeRuns, type FakeRuns } from './fake-runs.js'
import { json } from './helpers.js'

type Parts = NonNullable<PartsAnswer['parts']>

// The setup in the whole page, against a server in memory: what it asks for,
// what a person reads, and that no word of it is for a terminal.

let server: FakeRuns
let setup: SetupAnswer
let works: SetupWorks
let reviewers: ReviewersAnswer
let parts: Parts | undefined
let settings: Pick<Settings, 'wporgUsername' | 'keys'>
let templates: Pick<TemplateList, 'locale' | 'starters'> & { templates: Array<{ name: string }> }
// All that was shown in a test, for what must never be.
let shown: string

const LOCALES: LocalesAnswer['locales'] = [
  { id: 'tr', wp: 'tr_TR', name: 'Turkish' }, { id: 'nl', wp: 'nl_NL', name: 'Dutch' }, { id: 'nl/formal', wp: 'nl_NL_formal', name: 'Dutch (formal)' }, { id: 'de', wp: 'de_DE', name: 'German' },
]
const TURKISH = LOCALES[0]!
const steps = (patch: Partial<SetupAnswer['setup']['steps']> = {}, state: 'done' | 'missing' = 'done'): SetupAnswer['setup'] => ({
  steps: { locale: state, provider: state, keys: state, glossary: state, memory: state, rules: state, ...patch }, done: 0, total: 6,
})
const said = (route: string, i = -1) => JSON.parse(String(server.to(route).at(i)!.body)) as unknown

/** The server's side of work: it starts when it is asked for, and ends when the test says so. */
function startsWork<K extends keyof SetupWorks>(route: string, kind: K, work: (sent: Record<string, unknown>) => object): void {
  server.on(route, ({ sent }) => {
    works = { ...works, [kind]: { startedAt: 1, state: 'running', ...work(sent as Record<string, unknown>) } }
    server.tell('setup')
    return works
  })
}
async function ends(patch: SetupWorks, after: Partial<SetupAnswer> = {}) {
  works = { ...works, ...patch }
  setup = { ...setup, ...after }
  await act(async () => server.tell('setup'))
}

beforeEach(() => {
  shown = ''
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
  setup = { setup: steps({}, 'missing'), glossaryTerms: 0, memoryStrings: 0, hasRules: false, draftEngine: 'deepl', keys: { deepl: false, openai: false }, replies: { user: false, template: false }, usageAnswered: true }
  works = {}
  reviewers = { chosen: 'claude', choices: [{ id: 'none', state: 'ready' }] }
  parts = undefined
  settings = { wporgUsername: '', keys: { DEEPL_API_KEY: { state: 'missing' }, OPENAI_API_KEY: { state: 'missing' } } }
  templates = { locale: 'tr', templates: [], starters: ['approved', 'declined'] }
  server.on('GET /api/settings', () => settings)
  server.on('PUT /api/settings', ({ sent }) => {
    settings = { ...settings, ...(sent as object) }
    setup = { ...setup, replies: { ...setup.replies, user: settings.wporgUsername !== '' } }
    server.tell('settings')
    return settings
  })
  server.on('GET /api/settings/templates', () => templates)
  server.on('POST /api/settings/templates/:name', ({ params }) => {
    templates = { ...templates, templates: [{ name: params.name! }], starters: ['declined'] }
    setup = { ...setup, replies: { ...setup.replies, template: true } }
    server.tell('settings')
    return templates
  })
  server.on('GET /api/settings/models/:reviewer', () => ({ models: [], missing: 'no-answer' }))
  server.on('GET /api/setup', () => setup)
  server.on('GET /api/setup/works', () => works)
  server.on('GET /api/setup/reviewers', () => reviewers)
  server.on('GET /api/setup/parts', () => (parts === undefined ? {} : { locale: setup.locale, parts }))
  server.on('GET /api/locales', () => ({ locales: LOCALES, recent: [] }))
  for (const route of ['PUT /api/setup/reviewer', 'PUT /api/setup/drafts', 'PUT /api/setup/key', 'PUT /api/setup/usage', 'POST /api/setup/skip', 'POST /api/setup/finish']) server.on(route, () => setup)
  server.on('POST /api/setup/reviewers/check', () => reviewers)
  server.on('POST /api/setup/cancel', () => works)
})
afterEach(() => {
  shown += document.body.textContent
  cleanup()
  session.end()
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  expect(shown).not.toMatch(COMMAND)
})

async function open(path = '/setup') {
  history.replaceState(null, '', path)
  await session.start()
  render(<App />)
  await act(async () => {})
}
const main = () => screen.getByRole('main')
const text = () => main().textContent!.replace(/\s+/g, ' ')
const says = async (words: string) => {
  await waitFor(() => expect(text()).toContain(words))
  shown += document.body.textContent
}
const button = (name: string | RegExp) => within(main()).getByRole('button', { name })
const link = (name: string | RegExp) => within(main()).getByRole('link', { name })
/** After the work of a step: the one main button leads on, asks to be pressed, and has the focus. */
function isNextToPress(): void {
  const next = link(strings.next)
  expect(main().querySelectorAll('.ui-button-primary')).toHaveLength(1)
  expect(next.className).toContain('ui-button-primary')
  expect(next.className).toContain('ui-button-pulsing')
  expect(document.activeElement).toBe(next)
}
const at = (path: string) => waitFor(() => expect(location.pathname).toBe(path))
function choose(file: File): void {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  fireEvent.change(input)
}
async function pickLocale(words: string) {
  const field = await screen.findByRole('combobox', { name: strings.locale })
  act(() => field.focus())
  fireEvent.change(field, { target: { value: words } })
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1))
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  fireEvent.keyDown(field, { key: 'Enter' })
  fireEvent.keyUp(field, { key: 'Enter' })
}

// polyglots with a word after it that is one of its commands, and the
// programs behind the AIs as they are typed.
const COMMAND = /\bpolyglots (review|translate|fetch|setup|config|doctor|glossary (sync|import|edit|export)|rules (fetch|edit|check)|tm (fetch|import|export)|stats|split|lint|serve|locales?|usage-stats|update)\b|\b(claude|codex|agy) (auth|login|mcp)\b|\bcurl\b|\bnpm\b|\bin a terminal\b|--\w+/

describe('where it leads', () => {
  it.each<[string, Partial<SetupAnswer>, string]>([
    ['a new person', {}, 'locale'],
    ['one who has got as far as the AI', { setup: steps({ locale: 'done' }, 'missing') }, 'ai'],
    ['one whose AI is still looked for', { setup: steps({ provider: 'unknown', glossary: 'missing' }) }, 'done'],
    ['one who has only no key', { setup: steps({ keys: 'missing', memory: 'unknown', rules: 'missing' }) }, 'drafts'],
    ['one whose locale has no memory and no rules', { setup: steps({ memory: 'unknown', rules: 'missing' }) }, 'done'],
    ['one who has all of it, from the terminal app too', { setup: steps() }, 'done'],
    ['one who has been at the end and has no rules', { setup: { ...steps({ rules: 'missing', keys: 'missing', memory: 'unknown' }), finished: true } }, 'done'],
    ['one who has been at the end and has no glossary', { setup: { ...steps({ glossary: 'missing' }), finished: true } }, 'done'],
  ])('%s', async (_who, patch, step) => {
    setup = { ...setup, ...patch }
    await open()
    await at(`/setup/${step}`)
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe(strings.titles[step as keyof typeof strings.titles])
  })

  it('shows which steps are done, and leads back to each of them', async () => {
    setup = { ...setup, locale: TURKISH, setup: steps({ locale: 'done', provider: 'done' }, 'missing') }
    await open('/setup/drafts')
    await waitFor(() => expect(within(main()).getByRole('list', { name: 'Setup' })).toBeDefined())
    const list = within(main()).getByRole('list', { name: 'Setup' })
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['Locale (done)', 'Review AI (done)'])
    fireEvent.click(within(list).getByRole('button', { name: /AI/ }))
    await at('/setup/ai')
  })

  it('takes a step that is not there for the start', async () => {
    await open('/setup/nope')
    await at('/setup/locale')
  })
})

describe('the locale', () => {
  it('has none chosen at first, is found by its English name, and leads on', async () => {
    server.on('PUT /api/locale', () => ({ locales: LOCALES, current: 'tr', recent: ['tr'] }))
    await open('/setup/locale')
    expect(((await screen.findByRole('combobox', { name: strings.locale })) as HTMLInputElement).value).toBe('')
    fireEvent.click(button(strings.useLocale))
    await says(strings.localeMissing)
    expect(server.to('PUT /api/locale')).toEqual([])
    await pickLocale('Turkish')
    fireEvent.click(button(strings.useLocale))
    await at('/setup/ai')
    expect(said('PUT /api/locale')).toEqual({ locale: 'tr' })
  })

  it('stays with the words of the server when it refuses', async () => {
    server.refuse('PUT /api/locale', 400, 'No.')
    await open('/setup/locale')
    await pickLocale('German')
    fireEvent.click(button(strings.useLocale))
    await says('No.')
    expect(location.pathname).toBe('/setup/locale')
  })
})

describe('the AI', () => {
  beforeEach(() => {
    reviewers = { chosen: 'claude', choices: [{ id: 'claude', state: 'ready' }, { id: 'antigravity', state: 'signed-out' }, { id: 'codex', state: 'not-installed' }, { id: 'none', state: 'ready' }] }
  })

  it('has the one that is ready chosen, and takes another', async () => {
    await open('/setup/ai')
    await says(strings.states['signed-out'])
    expect((screen.getByRole('radio', { name: strings.reviewers.claude }) as HTMLInputElement).checked).toBe(true)
    expect(within(main()).getAllByRole('radio')).toHaveLength(2)
    fireEvent.click(screen.getByRole('radio', { name: strings.reviewers.none }))
    fireEvent.click(button(strings.useReviewer))
    await at('/setup/drafts')
    expect(said('PUT /api/setup/reviewer')).toEqual({ reviewer: 'none' })
  })

  // Beside "Use this one" the way on takes nothing that was picked, and says so.
  it('has a way on that leaves the choice as it is', async () => {
    setup = { ...setup, setup: steps({ provider: 'done' }) }
    await open('/setup/ai')
    await says(strings.useReviewer)
    expect(link('Go on without a change').getAttribute('href')).toBe('/setup/drafts')
    expect(within(main()).queryByRole('link', { name: strings.next })).toBeNull()
  })

  const HYDROGEN = { id: 'gemini-4-hydrogen-low', name: 'Gemini 4 Hydrogen (Low)' }
  const NEON = { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' }
  const google = (answer: object): void => {
    reviewers = { chosen: 'claude', choices: [{ id: 'claude', state: 'ready' }, { id: 'antigravity', state: 'ready' }, { id: 'none', state: 'ready' }] }
    server.on('GET /api/settings/models/:reviewer', ({ params }) => (params.reviewer === 'antigravity' ? answer : { models: [{ id: 'opus', name: 'Opus' }] }))
  }
  const model = () => screen.findByRole<HTMLInputElement>('combobox', { name: 'Model' })
  const chooseGoogle = async () => {
    await open('/setup/ai')
    fireEvent.click(await screen.findByRole('radio', { name: strings.reviewers.antigravity }))
  }

  it('has the recommended model chosen for a new installation, and saves it with the AI', async () => {
    google({ models: [NEON, HYDROGEN], recommended: HYDROGEN.id, preselect: HYDROGEN.id })
    await chooseGoogle()
    await waitFor(async () => expect((await model()).value).toBe(HYDROGEN.name))
    expect(text()).toContain('Recommended for reviews')
    fireEvent.click(button(strings.useReviewer))
    await at('/setup/drafts')
    expect(said('PUT /api/setup/reviewer')).toEqual({ reviewer: 'antigravity', model: HYDROGEN.id })
  })

  // Who presses the button before the agent has answered would get the slow
  // one that this is there to spare them.
  it('waits for the list when the button is pressed before it is there', async () => {
    let answer!: (value: Response) => void
    google({})
    server.on('GET /api/settings/models/:reviewer', () => new Promise<Response>((resolve) => (answer = resolve)))
    await chooseGoogle()
    await says('Looking for the models')
    fireEvent.click(button(strings.useReviewer))
    await act(async () => {})
    expect(server.to('PUT /api/setup/reviewer')).toEqual([])
    server.on('GET /api/settings/models/:reviewer', () => ({ models: [HYDROGEN], recommended: HYDROGEN.id, preselect: HYDROGEN.id }))
    await act(async () => answer(json({ models: [HYDROGEN], recommended: HYDROGEN.id, preselect: HYDROGEN.id })))
    await at('/setup/drafts')
    expect(said('PUT /api/setup/reviewer')).toEqual({ reviewer: 'antigravity', model: HYDROGEN.id })
  })

  it.each([
    ['it was chosen in polyglots', { chosen: NEON }, NEON.name],
    ['it was chosen in the agent', { own: NEON.name }, 'Its own default'],
  ])('replaces no model that the person has: %s', async (_name, has, shows) => {
    google({ models: [NEON, HYDROGEN], recommended: HYDROGEN.id, ...has })
    await chooseGoogle()
    await waitFor(async () => expect((await model()).value).toBe(shows))
    await waitFor(() => expect(text()).not.toContain('Looking for the models'))
    fireEvent.click(button(strings.useReviewer))
    await at('/setup/drafts')
    expect(said('PUT /api/setup/reviewer')).toEqual({ reviewer: 'antigravity' })
  })

  it('chooses none by itself where the server names none, and takes what the person chooses', async () => {
    // The server says for whom one is preselected.
    google({ models: [NEON, HYDROGEN], recommended: HYDROGEN.id })
    await chooseGoogle()
    await waitFor(() => expect(text()).not.toContain('Looking for the models'))
    const field = await model()
    expect(field.value).toBe('Its own default')
    fireEvent.click(within(field.closest('.ui-combo')! as HTMLElement).getByRole('button'))
    fireEvent.click(await screen.findByRole('option', { name: /Neon/ }))
    fireEvent.click(button(strings.useReviewer))
    await at('/setup/drafts')
    expect(said('PUT /api/setup/reviewer')).toEqual({ reviewer: 'antigravity', model: NEON.id })
  })

  it('goes on without a list, and says why there is none', async () => {
    google({ models: [], missing: 'signed-out' })
    await chooseGoogle()
    await says('because you are not signed in to Google')
    fireEvent.click(button(strings.useReviewer))
    await at('/setup/drafts')
    expect(said('PUT /api/setup/reviewer')).toEqual({ reviewer: 'antigravity' })
  })

  it('has none chosen when the one of the settings is not ready', async () => {
    reviewers = { chosen: 'claude', choices: [{ id: 'claude', state: 'not-installed' }, { id: 'none', state: 'ready' }] }
    await open('/setup/ai')
    await says(strings.whichReviewer)
    fireEvent.click(button(strings.useReviewer))
    await says(strings.reviewerMissing)
    expect(server.to('PUT /api/setup/reviewer')).toEqual([])
  })

  it('shows those that can be set up first, while there is no other choice than none', async () => {
    const titles = () => within(main()).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    await open('/setup/ai')
    await says(strings.others)
    expect(titles()).toEqual([strings.ready, strings.others])
    reviewers = { chosen: 'claude', choices: [{ id: 'codex', state: 'not-installed' }, { id: 'none', state: 'ready' }] }
    await act(async () => server.tell('setup'))
    await waitFor(() => expect(titles()).toEqual([strings.others, strings.ready]))
  })

  it('says before a sign-in that its page may send the person to a terminal, and where to come back to', async () => {
    await open('/setup/ai')
    await says(strings.signInEnds)
    // The one that is not installed signs in right after that.
    fireEvent.click(await screen.findByRole('button', { name: 'Install Codex' }))
    expect((await screen.findByRole('dialog')).textContent).toContain(strings.signInEnds)
    // What the page of an agent says is not ours to know.
    expect(strings.signInEnds).toMatch(/\bmay\b.*\bterminal\b.*\bthis window\b/)
  })

  it.each<ReviewersAnswer['choices'][number]['state']>(['not-connected', 'broken', 'not-found'])('says nothing of a sign-in where none comes: %s', async (state) => {
    reviewers = { chosen: 'claude', choices: [{ id: 'antigravity', state }, { id: 'none', state: 'ready' }] }
    await open('/setup/ai')
    await says(strings.states[state])
    expect(text()).not.toContain(strings.signInEnds)
  })

  it('installs one after a yes, shows how far it is, and says when it is ready', async () => {
    startsWork('POST /api/setup/reviewers/connect', 'reviewer', ({ reviewer, install }) => ({ reviewer, installs: install, stage: 'install' }))
    await open('/setup/ai')
    fireEvent.click(await screen.findByRole('button', { name: 'Install Codex' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('OpenAI')
    expect(server.to('POST /api/setup/reviewers/connect')).toEqual([])
    fireEvent.click(within(dialog).getByRole('button', { name: strings.installNow }))
    await says('Installing')
    expect(said('POST /api/setup/reviewers/connect')).toEqual({ reviewer: 'codex', install: true })
    await ends({ reviewer: { startedAt: 1, state: 'running', reviewer: 'codex', installs: true, stage: 'sign-in', signInUrl: 'https://auth.example/x' } })
    await says(strings.signInHow)
    expect(text()).toContain(strings.signInEnds)
    expect(link(new RegExp(strings.openSignIn)).getAttribute('href')).toBe('https://auth.example/x')
    reviewers = { chosen: 'codex', choices: [{ id: 'codex', state: 'ready' }] }
    await ends({ reviewer: { startedAt: 1, state: 'done', reviewer: 'codex', installs: true } })
    await says('Codex is ready')
    expect((screen.getByRole('radio', { name: strings.reviewers.codex }) as HTMLInputElement).checked).toBe(true)
  })

  it('does not install when the answer is no', async () => {
    await open('/setup/ai')
    fireEvent.click(await screen.findByRole('button', { name: 'Install Codex' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: strings.cancel }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(server.to('POST /api/setup/reviewers/connect')).toEqual([])
  })

  it('goes on after the page is loaded again, and can be stopped', async () => {
    works = { reviewer: { startedAt: 1, state: 'running', reviewer: 'antigravity', installs: false, stage: 'sign-in' } }
    await open('/setup/ai')
    await says('Setting up Antigravity')
    fireEvent.click(button(words.stop))
    await waitFor(() => expect(server.to('POST /api/setup/cancel')).toHaveLength(1))
    expect(said('POST /api/setup/cancel')).toEqual({ work: 'reviewer' })
    works = {}
    await act(async () => server.tell('setup'))
    await says(strings.whichReviewer)
  })

  it.each<SetupProblem>(['install', 'not-found', 'sign-in', 'connect', 'disk'])('says what to do when it failed: %s', async (problem) => {
    works = { reviewer: { startedAt: 1, state: 'failed', reviewer: 'codex', installs: true, problem } }
    await open('/setup/ai')
    await says('Codex is not ready')
    expect(text()).toContain(words.problems[problem])
    fireEvent.click(button(strings.checkAgain))
    await waitFor(() => expect(server.to('POST /api/setup/reviewers/check')).toHaveLength(1))
  })

  it('leads to the guide for one that it cannot help', async () => {
    reviewers = { chosen: 'claude', choices: [{ id: 'claude', state: 'broken' }, { id: 'none', state: 'ready' }] }
    await open('/setup/ai')
    await says(strings.states.broken)
    expect(link(new RegExp(strings.guide)).getAttribute('href')).toBe(strings.guides.claude)
  })
})

describe('the drafts', () => {
  it('want a key for DeepL, send it once, and never show it', async () => {
    await open('/setup/drafts')
    fireEvent.click(await screen.findByRole('radio', { name: strings.engines.deepl }))
    fireEvent.click(button(strings.save))
    await says(strings.keyMissing)
    const field = screen.getByLabelText(strings.key('deepl')) as HTMLInputElement
    expect(field.type).toBe('password')
    fireEvent.change(field, { target: { value: 'secret-key' } })
    fireEvent.click(button(strings.save))
    await at('/setup/replies')
    expect([said('PUT /api/setup/key'), said('PUT /api/setup/drafts')]).toEqual([{ engine: 'deepl', key: 'secret-key' }, { engine: 'deepl' }])
    expect(document.body.innerHTML).not.toContain('secret-key')
  })

  it.each([['saved', 'keyThere'], ['environment', 'keyOutside']] as const)('show how the key begins and ends that is there: %s', async (state, words) => {
    setup = { ...setup, keys: { deepl: false, openai: true } }
    settings = { ...settings, keys: { ...settings.keys, OPENAI_API_KEY: { state, hint: 'sk-…a1b2' } } }
    await open('/setup/drafts')
    fireEvent.click(await screen.findByRole('radio', { name: strings.engines.openai }))
    await says(strings[words])
    expect((screen.getByLabelText(strings.key('openai')) as HTMLInputElement).placeholder).toBe('sk-…a1b2')
    fireEvent.click(screen.getByRole('radio', { name: strings.engines.deepl }))
    expect((screen.getByLabelText(strings.key('deepl')) as HTMLInputElement).placeholder).toBe('')
  })

  it('want none when there is one, or for what needs none', async () => {
    setup = { ...setup, keys: { deepl: false, openai: true } }
    await open('/setup/drafts')
    fireEvent.click(await screen.findByRole('radio', { name: strings.engines.openai }))
    await says(strings.keyThere)
    fireEvent.click(screen.getByRole('radio', { name: strings.engines.none }))
    fireEvent.click(button(strings.save))
    await at('/setup/replies')
    expect(said('PUT /api/setup/drafts')).toEqual({ engine: 'none' })
    expect(server.to('PUT /api/setup/key')).toEqual([])
  })

  it.each([[false, false], [true, true]])('have DeepL chosen only with a key for it: %s', async (deepl, isChosen) => {
    // Passed, which counts as done, or done.
    setup = { ...setup, setup: steps({ keys: 'done' }), keys: { deepl, openai: false } }
    await open('/setup/drafts')
    expect(((await screen.findByRole('radio', { name: strings.engines.deepl })) as HTMLInputElement).checked).toBe(isChosen)
  })

  it('offer a model of this computer only where the server does', async () => {
    server.engines = { ...server.engines, engines: server.engines.engines.filter(({ id }) => id !== 'local') }
    await open('/setup/drafts')
    await screen.findByRole('radio', { name: strings.engines.none })
    expect(screen.queryByRole('radio', { name: strings.engines.local })).toBeNull()
    server.engines = { ...server.engines, engines: [...server.engines.engines, { id: 'local', model: 'qwen3:8b' }] }
    await act(async () => server.tell('setup'))
    await screen.findByRole('radio', { name: strings.engines.local })
  })

  it('can be passed, which is written down', async () => {
    await open('/setup/drafts')
    fireEvent.click(await screen.findByRole('button', { name: strings.later }))
    await at('/setup/replies')
    expect(said('POST /api/setup/skip')).toEqual({ step: 'keys' })
  })
})

it('says what the server says of a broken config', async () => {
  setup = { ...setup, problem: 'The file with your settings has a mistake in it: /home/me/config.json' }
  await open('/setup/locale')
  await says('The file with your settings has a mistake in it: /home/me/config.json')
})

describe('what belongs to the locale', () => {
  const HERE: Parts = { glossary: { state: 'here', count: 513 }, memory: { state: 'here', count: 69_302 }, rules: { state: 'here' } }
  const row = async (name: string) => (await screen.findAllByRole('listitem')).find((one) => one.closest('ul')?.getAttribute('aria-label') === words.partsOf('Turkish') && one.textContent!.startsWith(name))!
  /** What the bar of a part says, where it has one. */
  const bar = async (name: string) => {
    const found = within(await row(name)).queryByRole('progressbar')
    return found === null ? undefined : (found.getAttribute('aria-valuetext') ?? found.getAttribute('aria-label'))
  }
  const now = async (patch: Partial<Parts>, tell = true) => {
    parts = { ...parts!, ...patch }
    if (tell) await act(async () => server.tell('setup'))
  }
  beforeEach(() => {
    setup = { ...setup, locale: TURKISH }
    parts = { glossary: { state: 'running' }, memory: { state: 'running' }, rules: { state: 'waiting' } }
  })

  it('is told of before the button, and begins with it while the person goes on', async () => {
    setup = { ...setup, locale: undefined as never }
    parts = undefined
    server.on('PUT /api/locale', () => {
      setup = { ...setup, locale: TURKISH }
      parts = { glossary: { state: 'running' }, memory: { state: 'running' }, rules: { state: 'running' } }
      server.tell('setup')
      return { locales: LOCALES, current: 'tr', recent: ['tr'], getting: ['glossary', 'memory', 'rules'] }
    })
    await open('/setup/locale')
    await says(words.gets)
    for (const word of ['glossary', 'memory', 'rules', 'translate.wordpress.org', 'polyglots-data']) expect(words.gets).toContain(word)
    expect(button(strings.useLocale).compareDocumentPosition(screen.getByText(words.gets)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await pickLocale('Turkish')
    fireEvent.click(button(strings.useLocale))
    await at('/setup/ai')
    expect(await bar('Glossary')).toBe(`Glossary: ${words.states.running}`)
  })

  it('is asked for again when the same locale is confirmed, as one that was chosen in the terminal app can lack all of it', async () => {
    server.on('PUT /api/locale', () => ({ locales: LOCALES, current: 'tr', recent: ['tr'] }))
    await open('/setup/locale')
    await screen.findByRole('combobox', { name: strings.locale })
    fireEvent.click(button(strings.useLocale))
    await at('/setup/ai')
    expect(said('PUT /api/locale')).toEqual({ locale: 'tr' })
  })

  it.each(['ai', 'drafts', 'replies', 'done'])('shows how each part stands on the step %s, with the way to files of one’s own', async (step) => {
    await open(`/setup/${step}`)
    expect(await bar('Glossary')).toBe(`Glossary: ${words.states.running}`)
    expect((await row('Rules')).textContent).toBe(`Rules${words.states.waiting}`)
    expect(within(main()).getByRole('heading', { name: words.partsOf('Turkish') }).parentElement!.contains(link(words.ownFiles))).toBe(true)
    expect(link(words.ownFiles).getAttribute('href')).toBe('/settings?tab=locale')
  })

  it('counts while the memory is read, and says what each came to, on whichever step', async () => {
    await open('/setup/ai')
    expect(await bar('Memory')).toBe(`Memory: ${words.states.running}`)
    // Nobody tells of this: the page asks.
    await now({ memory: { state: 'running', done: 5000, total: 69_302 } }, false)
    await waitFor(async () => expect(await bar('Memory')).toBe('5,000 of 69,302 strings'), { timeout: 3000 })
    await act(async () => fireEvent.click(link(strings.skip)))
    await at('/setup/drafts')
    await now(HERE)
    await waitFor(async () => expect((await row('Glossary')).textContent).toBe('Glossary513 terms'))
    expect([(await row('Memory')).textContent, (await row('Rules')).textContent]).toEqual(['Memory69,302 strings', `Rules${words.states.here}`])
    expect(document.querySelector('.ui-hidden[aria-live]')!.textContent).toContain('Glossary: 513 terms')
    const asked = server.to('GET /api/setup/parts').length
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1200)))
    expect(server.to('GET /api/setup/parts')).toHaveLength(asked)
  })

  it('has no alarm about what is not published', async () => {
    parts = { glossary: { state: 'none' }, memory: { state: 'none' }, rules: { state: 'none', hasDraft: true } }
    await open('/setup/ai')
    expect((await row('Glossary')).textContent).toBe(`Glossary${words.states.none}`)
    expect((await row('Rules')).textContent).toBe(`Rules${words.states.draft}${words.draftWhat}`)
    for (const name of ['Glossary', 'Memory', 'Rules']) expect((await row(name)).querySelector('.ui-tone-warn, .ui-tone-danger, button')).toBeNull()
  })

  it('says what failed in plain words, and tries that one again', async () => {
    parts = { ...HERE, memory: { state: 'failed', problem: 'no-answer' } }
    server.on('POST /api/setup/parts', () => {
      parts = { ...HERE, memory: { state: 'running' } }
      server.tell('setup')
      return { locale: TURKISH, parts }
    })
    await open('/setup/ai')
    expect((await row('Memory')).textContent).toContain(words.problems['no-answer'])
    fireEvent.click(within(await row('Memory')).getByRole('button', { name: words.tryAgain }))
    await waitFor(async () => expect(await bar('Memory')).toBe(`Memory: ${words.states.running}`))
    expect(said('POST /api/setup/parts')).toEqual({ part: 'memory' })
    // And the way on is there all the time.
    expect(link(strings.skip).getAttribute('href')).toBe('/setup/drafts')
  })

  it.each<[string, Parts['memory'], string]>([
    ['with the reason of now', { state: 'failed', problem: 'no-answer', isIncomplete: true }, words.problems['no-answer']],
    ['after a start of the server', { state: 'incomplete' }, words.incompleteWhat],
  ])('says of a memory that broke off that it is not whole, with no number: %s', async (_what, memory, why) => {
    parts = { ...HERE, memory }
    await open('/setup/ai')
    expect((await row('Memory')).textContent).toBe(`Memory${words.states.incomplete}${why}${words.tryAgain}`)
    expect((await row('Memory')).querySelector('.ui-tone-warn')).not.toBeNull()
  })

  it.each([['missing', 'download'], ['declined', 'download']] as const)('can be fetched when it is %s', async (state, name) => {
    parts = { ...HERE, memory: { state } }
    server.on('POST /api/setup/parts', () => ({ locale: TURKISH, parts }))
    await open('/setup/ai')
    fireEvent.click(within(await row('Memory')).getByRole('button', { name: words[name] }))
    await waitFor(() => expect(server.to('POST /api/setup/parts')).toHaveLength(1))
  })

  it.each(['glossary', 'memory', 'rules'])('has the old address of its step lead to where it stands now: %s', async (step) => {
    const before = history.length
    await open(`/setup/${step}`)
    await at('/setup/ai')
    expect(history.length).toBe(before)
  })

  it('has it lead to the locale while there is none', async () => {
    setup = { ...setup, locale: undefined as never }
    parts = undefined
    await open('/setup/glossary')
    await at('/setup/locale')
    expect(text()).not.toContain(words.ownFiles)
  })
})

describe('the replies', () => {
  beforeEach(() => {
    setup = { ...setup, locale: TURKISH }
  })

  it('come after the machine translation, and can be passed', async () => {
    setup = { ...setup, setup: steps({ keys: 'done' }, 'missing') }
    await open('/setup/drafts')
    fireEvent.click(await screen.findByRole('link', { name: strings.next }))
    await at('/setup/replies')
    await says(strings.userWhat)
    expect(link(strings.skip).getAttribute('href')).toBe('/setup/done')
    expect([server.to('PUT /api/settings'), server.to('POST /api/settings/templates/approved')]).toEqual([[], []])
  })

  it('take the user name, by the check of the settings', async () => {
    await open('/setup/replies')
    const field = await screen.findByLabelText<HTMLInputElement>(strings.user)
    server.refuse('PUT /api/settings', 400, 'A WordPress.org user name has only letters, digits, hyphens and underscores.')
    fireEvent.change(field, { target: { value: 'a b' } })
    fireEvent.click(button(strings.saveUser))
    await says('A WordPress.org user name has only letters')
    expect(field.value).toBe('a b')
    server.allow('PUT /api/settings')
    fireEvent.change(field, { target: { value: ' somebody ' } })
    fireEvent.click(button(strings.saveUser))
    await waitFor(() => expect(said('PUT /api/settings')).toEqual({ wporgUsername: 'somebody' }))
    await waitFor(() => expect(link(strings.next).getAttribute('href')).toBe('/setup/done'))
    expect(field.value).toBe('somebody')
  })

  // Before the next one, whose announcement is still there for some seconds.
  it('call for nothing when the template was there before', async () => {
    setup = { ...setup, replies: { user: false, template: true } }
    await open('/setup/replies')
    await says(strings.hasTemplate('Turkish'))
    expect(link(strings.next).className).not.toContain('pulsing')
    expect(document.querySelector('.ui-hidden[aria-live]')!.textContent).not.toContain(strings.hasTemplate('Turkish'))
  })

  it('make a template from the starter text, and lead to where it is changed', async () => {
    await open('/setup/replies')
    fireEvent.click(await screen.findByRole('button', { name: strings.makeTemplate }))
    await says(strings.hasTemplate('Turkish'))
    expect(said('POST /api/settings/templates/approved')).toEqual({ locale: 'tr' })
    expect(link(strings.changeTemplate).getAttribute('href')).toBe('/settings?tab=replies')
    expect(within(main()).queryByRole('button', { name: strings.makeTemplate })).toBeNull()
    // The button that had the focus is gone.
    isNextToPress()
    expect(document.querySelector('.ui-hidden[aria-live]')!.textContent).toContain(strings.hasTemplate('Turkish'))
  })

  it.each([['skip', '/setup/done'], ['back', '/setup/drafts']] as const)('save a user name that was only typed on the way out: %s', async (way, path) => {
    await open('/setup/replies')
    fireEvent.change(await screen.findByLabelText(strings.user), { target: { value: 'somebody' } })
    fireEvent.click(button(strings[way]))
    await at(path)
    expect(said('PUT /api/settings')).toEqual({ wporgUsername: 'somebody' })
  })

  it('stay with one that the server refuses, and say why', async () => {
    server.refuse('PUT /api/settings', 400, 'A WordPress.org user name has only letters, digits, hyphens and underscores.')
    setup = { ...setup, replies: { user: false, template: true } }
    await open('/setup/replies')
    const field = await screen.findByLabelText<HTMLInputElement>(strings.user)
    fireEvent.change(field, { target: { value: 'a b' } })
    fireEvent.click(button(strings.next))
    await says('A WordPress.org user name has only letters')
    expect([location.pathname, field.value]).toEqual(['/setup/replies', 'a b'])
    // Taken back, it is no reason to stay.
    fireEvent.change(field, { target: { value: '' } })
    fireEvent.click(link(strings.next))
    await at('/setup/done')
  })

  it('have the user name asked for without a locale, and a template with one', async () => {
    setup = { ...setup, locale: undefined as never }
    await open('/setup/replies')
    await says(strings.needsLocale)
    expect(screen.getByLabelText(strings.user)).toBeDefined()
    expect(within(main()).queryByRole('button', { name: strings.makeTemplate })).toBeNull()
  })

  it.each([[true, true, strings.stepStates.done], [true, false, strings.stepStates.optional], [false, true, strings.stepStates.optional]])('are done with both, as the last step says: %s, %s', async (user, template, state) => {
    setup = { ...setup, setup: steps(), replies: { user, template } }
    await open('/setup/done')
    await says(strings.isComplete)
    expect(within(main()).getByRole('row', { name: new RegExp(strings.titles.replies) }).textContent).toContain(state)
  })
})

describe('the end', () => {
  it('leads to a first review, and is written down once', async () => {
    setup = { ...setup, locale: TURKISH, setup: steps({ keys: 'missing' }) }
    await open('/setup/done')
    await says(strings.isComplete)
    expect([link(strings.review).getAttribute('href'), link(strings.fetch).getAttribute('href')]).toEqual(['/review', '/fetch'])
    expect(text()).toContain(strings.stepStates.optional)
    await act(async () => server.tell('setup'))
    expect(server.to('POST /api/setup/finish')).toHaveLength(1)
  })

  it('writes nothing down for who has been here', async () => {
    setup = { ...setup, locale: TURKISH, setup: { ...steps(), finished: true } }
    await open('/setup/done')
    await says(strings.isComplete)
    expect(server.to('POST /api/setup/finish')).toEqual([])
  })

  it('names what a review still needs, and leads there', async () => {
    setup = { ...setup, locale: TURKISH, setup: steps({ provider: 'missing', glossary: 'missing', memory: 'missing' }) }
    await open('/setup/done')
    await says('Still missing: Review AI and Glossary.')
    expect(link(strings.goThere).getAttribute('href')).toBe('/setup/ai')
    expect(text()).not.toContain(strings.isComplete)
  })

  it('leads to the locale in the settings when only the glossary is missing', async () => {
    setup = { ...setup, locale: TURKISH, setup: steps({ glossary: 'missing' }) }
    await open('/setup/done')
    await says('Still missing: Glossary.')
    expect(link(strings.goThere).getAttribute('href')).toBe('/settings?tab=locale')
  })

  it('does not warn of a glossary that is on its way', async () => {
    setup = { ...setup, locale: TURKISH, setup: { ...steps({ glossary: 'missing' }), coming: ['glossary'] } }
    await open('/setup/done')
    await says(strings.almostReady)
    expect(text()).not.toContain(strings.isNotComplete)
    expect(within(main()).queryByRole('link', { name: strings.goThere })).toBeNull()
    setup = { ...setup, setup: steps() }
    await act(async () => server.tell('setup'))
    await says(strings.isComplete)
  })

  it('asks about the totals before the way out, and takes no answer for no yes', async () => {
    setup = { ...setup, locale: TURKISH, setup: steps(), usageAnswered: false }
    await open('/setup/done')
    await says(strings.usageWhat)
    const [yes, no] = [strings.usageYes, strings.usageNo].map((name) => screen.getByRole('radio', { name }) as HTMLInputElement)
    expect([yes!.checked, no!.checked]).toEqual([false, false])
    // Read and reached before the main button.
    expect(yes!.compareDocumentPosition(link(strings.review)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(link(strings.usageSee).getAttribute('href')).toBe('/settings?tab=app')
    fireEvent.click(link(strings.review))
    await at('/review')
    expect(server.to('PUT /api/setup/usage')).toEqual([])
  })

  it('asks above the steps too, when something is missing', async () => {
    setup = { ...setup, locale: TURKISH, setup: steps({ glossary: 'missing' }), usageAnswered: false }
    await open('/setup/done')
    await says(strings.isNotComplete)
    const yes = screen.getByRole('radio', { name: strings.usageYes })
    expect(yes.compareDocumentPosition(screen.getByRole('grid', { name: strings.summary })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('says all that is sent of the totals', () => {
    // Each part of UsagePayload, src/usage/payload.ts.
    for (const part of ['reviewed', 'translated', 'repaired', 'projects', 'mistake', 'version', 'random id']) expect(strings.usageWhat).toContain(part)
  })

  it('asks about the totals until there is an answer, which can be changed while it stands there', async () => {
    setup = { ...setup, locale: TURKISH, setup: steps(), usageAnswered: false }
    server.on('PUT /api/setup/usage', () => {
      setup = { ...setup, usageAnswered: true }
      server.tell('setup')
      return setup
    })
    await open('/setup/done')
    await says(strings.usageWhat)
    fireEvent.click(screen.getByRole('radio', { name: strings.usageYes }))
    await says(strings.usageSaved)
    expect(said('PUT /api/setup/usage')).toEqual({ share: true })
    fireEvent.click(screen.getByRole('radio', { name: strings.usageNo }))
    await waitFor(() => expect(server.to('PUT /api/setup/usage')).toHaveLength(2))
    expect(said('PUT /api/setup/usage')).toEqual({ share: false })
    cleanup()
    session.end()
    await open('/setup/done')
    await says(strings.isComplete)
    expect(text()).not.toContain(strings.usage)
  })

  // A yes that stays though the person has taken it back is the worst that this
  // screen can do.
  it('saves the last answer, also when it comes while the one before is saved', async () => {
    setup = { ...setup, locale: TURKISH, setup: steps(), usageAnswered: false }
    let saved: boolean | undefined
    server.on('PUT /api/setup/usage', async ({ sent }) => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      saved = (sent as { share: boolean }).share
      return setup
    })
    await open('/setup/done')
    fireEvent.click(await screen.findByRole('radio', { name: strings.usageYes }))
    fireEvent.click(screen.getByRole('radio', { name: strings.usageNo }))
    await says(strings.usageSaved)
    expect(server.to('PUT /api/setup/usage').map(({ body }) => JSON.parse(String(body)) as unknown)).toEqual([{ share: true }, { share: false }])
    expect(saved).toBe(false)
    expect((screen.getByRole('radio', { name: strings.usageNo }) as HTMLInputElement).checked).toBe(true)
  })

  it('still saves a no when the yes before it could not be saved', async () => {
    setup = { ...setup, locale: TURKISH, setup: steps(), usageAnswered: false }
    let asked = 0
    server.on('PUT /api/setup/usage', async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      return ++asked === 1 ? json({ message: 'Not now.' }, 500) : setup
    })
    await open('/setup/done')
    fireEvent.click(await screen.findByRole('radio', { name: strings.usageYes }))
    fireEvent.click(screen.getByRole('radio', { name: strings.usageNo }))
    await says(strings.usageSaved)
    expect(said('PUT /api/setup/usage')).toEqual({ share: false })
  })

  it('shows no answer that was not saved', async () => {
    setup = { ...setup, locale: TURKISH, setup: steps(), usageAnswered: false }
    server.refuse('PUT /api/setup/usage', 409, 'The file with your settings has a mistake in it.')
    await open('/setup/done')
    fireEvent.click(await screen.findByRole('radio', { name: strings.usageYes }))
    await says('The file with your settings has a mistake in it.')
    expect((screen.getByRole('radio', { name: strings.usageYes }) as HTMLInputElement).checked).toBe(false)
  })
})

it('says so when the server cannot answer, with a way to ask again', async () => {
  server.on('GET /api/setup', () => json({ message: 'It cannot be read.' }, 500))
  await open()
  await says('It cannot be read.')
  expect(button('Try again')).toBeDefined()
})

// The engine's messages name commands, which this screen must not (N-60).
it('has no command for a terminal in any of its words', () => {
  const all: string[] = []
  const walk = (value: unknown): void => {
    if (typeof value === 'string') all.push(value)
    else if (typeof value === 'function') {
      for (const args of [['claude', 'Turkish', 'Turkish'], [2, 2, 'Turkish'], [['a', 'b']]]) {
        try {
          const made = (value as (...given: unknown[]) => unknown)(...args)
          if (typeof made === 'string') all.push(made)
        } catch {
          // Given what it is not made for.
        }
      }
    } else if (typeof value === 'object' && value !== null) Object.values(value).forEach(walk)
  }
  walk(strings)
  walk(words)
  expect(all.length).toBeGreaterThan(120)
  expect(all.filter((words) => COMMAND.test(words))).toEqual([])
  expect(COMMAND.test('Set it up with: polyglots setup --locale tr')).toBe(true)
  expect(COMMAND.test('run agy login to sign in')).toBe(true)
})
