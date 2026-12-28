// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FolderList, KeyName, LocaleInfo, LocalModelInfo, ReplyTemplate, Settings, StarterName, TemplateList, UsageInfo } from '../../src/serve/api-types.js'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { fakeRuns, type FakeRuns } from './fake-runs.js'
import { COMMAND } from './command-words.js'
import { json } from './helpers.js'

let server: FakeRuns
let settings: Settings
let templates: TemplateList
let folder: { path: string; isDefault: boolean }
let locale: string | undefined
let localModel: LocalModelInfo

const KEY = 'sk-very-secret-0123456789'
const template = (name: string, text: string, isStarter = false): ReplyTemplate => ({ name, text, isStarter, clean: `clean: ${text}`, withProblems: `problems: ${text}` })
const HOME: FolderList = { id: 'home', path: '/home/me', folders: [{ id: 'work', name: 'Work' }, { id: 'music', name: 'Music' }] }
const WORK: FolderList = { id: 'work', path: '/home/me/Work', parent: 'home', folders: [] }

const LOCALES: LocaleInfo[] = [
  { id: 'de', wp: 'de_DE', name: 'German' }, { id: 'pt', wp: 'pt_PT', name: 'Portuguese' }, { id: 'pt-br', wp: 'pt_BR', name: 'Brazilian Portuguese' }, { id: 'tr', wp: 'tr_TR', name: 'Turkish' },
]

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  settings = {
    reviewProvider: 'claude', claudeModel: '', antigravityModel: '', codexModel: '', codexEffort: '', efforts: ['low', 'high'], defaultDraftEngine: 'none', batchSize: 25, consistencyTtlDays: 30,
    wporgUsername: 'me', usageStats: false, problemReports: 'ask', updateCheck: true, autoSyncGlossary: false, debug: false, startAtSignIn: false,
    keys: { DEEPL_API_KEY: { state: 'saved', hint: 'abc…' }, OPENAI_API_KEY: { state: 'missing' } },
  }
  templates = { locale: 'tr', templates: [template('approved', 'Merhaba')], starters: ['declined'] }
  folder = { path: '/home/me/polyglots', isDefault: true }
  locale = 'tr'
  localModel = { state: 'unreachable', model: 'qwen3:8b', isOffered: { reviewer: false, engine: false } }
  server = fakeRuns()
  server.on('GET /api/settings', () => settings)
  server.on('PUT /api/settings', ({ sent }) => (settings = { ...settings, ...(sent as Partial<Settings>) }))
  server.on('GET /api/locales', () => ({ locales: LOCALES, recent: [], ...(locale === undefined ? {} : { current: locale }) }))
  server.on('PUT /api/locale', ({ sent }) => {
    locale = (sent as { locale: string }).locale
    return { locales: LOCALES, recent: [locale], current: locale }
  })
  server.on('GET /api/setup/parts', () => ({}))
  server.on('GET /api/setup/works', () => ({}))
  server.on('GET /api/settings/local-model', () => localModel)
  server.on('PUT /api/settings/keys/:name', ({ params }) => (settings = { ...settings, keys: { ...settings.keys, [params.name as KeyName]: { state: 'saved', hint: 'sk-…6789' } } }))
  server.on('DELETE /api/settings/keys/:name', ({ params }) => (settings = { ...settings, keys: { ...settings.keys, [params.name as KeyName]: { state: 'missing' } } }))
  server.on('GET /api/settings/usage', (): UsageInfo => ({ status: 'off', payload: '{\n  "reviews": 12\n}' }))
  server.on('GET /api/settings/folder', () => folder)
  server.on('GET /api/settings/folders', ({ query }) => (query.get('in') === 'work' ? WORK : query.get('in') === 'music' ? json({ message: 'Music cannot be opened.' }, 403) : HOME))
  server.on('PUT /api/settings/folder', () => (folder = { path: WORK.path, isDefault: false }))
  server.on('DELETE /api/settings/folder', () => (folder = { path: '/home/me/polyglots', isDefault: true }))
  server.on('GET /api/settings/templates', () => templates)
  server.on('POST /api/settings/templates/:name', ({ params }) => {
    const name = params.name as StarterName
    return (templates = { ...templates, templates: [...templates.templates, template(name, `starter of ${name}`, true)], starters: templates.starters.filter((s) => s !== name) })
  })
  server.on('PUT /api/settings/templates/:name', ({ params, sent }) => (templates = { ...templates, templates: templates.templates.map((t) => (t.name === params.name ? template(t.name, (sent as { text: string }).text) : t)) }))
  server.on('POST /api/settings/templates/:name/reset', ({ params }) => (templates = { ...templates, templates: templates.templates.map((t) => (t.name === params.name ? template(t.name, 'the original', true) : t)) }))
  server.on('DELETE /api/settings/templates/:name', ({ params }) => (templates = { ...templates, templates: templates.templates.filter((t) => t.name !== params.name) }))
  server.on('GET /api/settings/about', () => ({ version: '1.16.0', settingsFolder: '/home/me/.config/polyglots', dataFolder: '/home/me/.local/share/polyglots' }))
  server.on('POST /api/settings/reveal', () => ({ opened: server.opensFolder }))
  server.on('GET /THIRD-PARTY-NOTICES.txt', () => new Response('React, MIT'))
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(tab?: string) {
  history.replaceState(null, '', tab === undefined ? '/settings' : `/settings?tab=${tab}`)
  await session.start()
  render(<App />)
  await act(async () => {})
}
const main = () => screen.getByRole('main')
const text = () => main().textContent!.replace(/\s+/g, ' ')
const says = (words: string) => waitFor(() => expect(text()).toContain(words))
/** What a dialog says, which stands beside the page. */
const asks = () => screen.getByRole('dialog').textContent!
const dialogSays = (words: string) => waitFor(() => expect(asks()).toContain(words))
const button = (name: string) => screen.findByRole('button', { name })
const press = async (name: string) => fireEvent.click(await button(name))
const field = (name: string) => screen.findByLabelText<HTMLInputElement>(name, { selector: 'input, textarea' })
const sent = (route: string) => server.to(route).map(({ body }) => JSON.parse(String(body)) as unknown)
const tab = (name: string) => screen.getByRole('tab', { name })

describe('the parts of the settings', () => {
  it('has the one that is open in the address', async () => {
    await open()
    expect(tab('Locale').getAttribute('aria-selected')).toBe('true')
    fireEvent.click(tab('Files'))
    await waitFor(() => expect(location.search).toBe('?tab=files'))
    await says('/home/me/polyglots')
  })

  // The last step of the setup says that the person can come back to it, and
  // Home leads there only while something is missing.
  it.each([undefined, 'app', 'about'])('has a way to the setup beside every one of them: %s', async (part) => {
    await open(part)
    expect((await screen.findByRole('link', { name: 'Go to setup' })).getAttribute('href')).toBe('/setup')
  })

  it('opens the first for one that is not there', async () => {
    await open('nope')
    expect(tab('Locale').getAttribute('aria-selected')).toBe('true')
  })

  it('has About when the settings themselves are broken', async () => {
    server.refuse('GET /api/settings', 500, 'Invalid JSON in config file /home/me/.config/polyglots/config.json')
    await open()
    await says('Invalid JSON')
    fireEvent.click(tab('About'))
    await says('Version 1.16.0')
    expect(text()).toContain('/home/me/.config/polyglots')
  })
})

describe('the locale', () => {
  it('is found by its English name, and saved when it is chosen', async () => {
    await open()
    const input = await screen.findByRole<HTMLInputElement>('combobox', { name: 'Your locale' })
    expect(input.value).toBe('Türkçe')
    act(() => input.focus())
    fireEvent.change(input, { target: { value: 'Brazil' } })
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1))
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(sent('PUT /api/locale')).toEqual([{ locale: 'pt-br' }]))
    await waitFor(() => expect(input.value).toBe('Português (pt_BR)'))
    expect(server.to('PUT /api/settings')).toEqual([])
  })

  // As in the setup, which has the same list.
  it('is found by the code of WordPress, and goes back when it was refused', async () => {
    server.refuse('PUT /api/locale', 409, 'The file with your settings has a mistake in it: /c.json')
    await open()
    const input = await screen.findByRole<HTMLInputElement>('combobox', { name: 'Your locale' })
    act(() => input.focus())
    fireEvent.change(input, { target: { value: 'de_DE' } })
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1))
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    await says('has a mistake in it: /c.json')
    expect(input.value).toBe('Türkçe')
  })
})

describe('the AI', () => {
  it('saves the reviewer at once', async () => {
    await open('ai')
    fireEvent.click(await screen.findByRole('radio', { name: 'Google' }))
    await waitFor(() => expect(sent('PUT /api/settings')).toEqual([{ reviewProvider: 'antigravity' }]))
    await waitFor(() => expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Google' }).checked).toBe(true))
  })

  it('goes back when the server refuses, and says why', async () => {
    server.refuse('PUT /api/settings', 400, 'There is no such reviewer.')
    await open('ai')
    fireEvent.click(await screen.findByRole('radio', { name: 'Google' }))
    await says('There is no such reviewer.')
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Claude' }).checked).toBe(true)
  })

  it('offers a local model only where the server does', async () => {
    await open('ai')
    await screen.findByRole('radio', { name: 'Google' })
    expect(screen.queryByRole('radio', { name: 'A model on this computer' })).toBeNull()
    settings = { ...settings, reviewProvider: 'local', batchLimit: 10 }
    localModel = { ...localModel, isOffered: { reviewer: true, engine: false } }
    server.tell('settings')
    await says('The program for local models does not answer.')
    expect(text()).toContain('gets 10 at a time')
    expect(screen.getAllByRole('radio', { name: 'A model on this computer' })).toHaveLength(1)
    localModel = { state: 'installed', model: 'qwen3:8b', isOffered: { reviewer: true, engine: true } }
    server.tell('settings')
    await waitFor(() => expect(screen.getAllByRole('radio', { name: 'A model on this computer' })).toHaveLength(2))
  })

  const HYDROGEN = { id: 'gemini-4-hydrogen-low', name: 'Gemini 4 Hydrogen (Low)' }
  const NEON = { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' }
  const modelField = () => screen.findByRole<HTMLInputElement>('combobox', { name: 'Model' })
  const openList = async () => {
    const field = await modelField()
    fireEvent.click(within(field.closest('.ui-combo')!).getByRole('button'))
    await screen.findAllByRole('option')
  }
  const optionTexts = () => screen.getAllByRole('option').map((option) => option.textContent)

  it('has the models of the reviewer that is chosen, the recommended one first, and saves one by its id', async () => {
    settings = { ...settings, reviewProvider: 'antigravity' }
    server.on('GET /api/settings/models/:reviewer', ({ params }) => (params.reviewer === 'antigravity' ? { models: [NEON, HYDROGEN], recommended: HYDROGEN.id, own: NEON.name } : json({ message: 'no' }, 404)))
    await open('ai')
    await waitFor(async () => expect((await modelField()).value).toBe('The agent’s own default'))
    await waitFor(() => expect(text()).not.toContain('Looking for the models'))
    await openList()
    expect(optionTexts()).toEqual(['The agent’s own defaultNow Gemini 4 Neon (High), by its own settings', 'Gemini 4 Hydrogen (Low)Recommended for reviews', 'Gemini 4 Neon (High)'])
    fireEvent.click(screen.getAllByRole('option')[1]!)
    await waitFor(() => expect(sent('PUT /api/settings')).toEqual([{ antigravityModel: HYDROGEN.id }]))
    await waitFor(async () => expect((await modelField()).value).toBe(HYDROGEN.name))
    await openList()
    fireEvent.click(screen.getAllByRole('option')[0]!)
    await waitFor(() => expect(sent('PUT /api/settings')).toEqual([{ antigravityModel: HYDROGEN.id }, { antigravityModel: '' }]))
  })

  it.each([['signed-out', 'because you are not signed in to Google'], ['no-answer', 'because Google did not answer']])('keeps the saved model and the own one when there is no list: %s', async (missing, why) => {
    settings = { ...settings, reviewProvider: 'antigravity', antigravityModel: HYDROGEN.id }
    server.on('GET /api/settings/models/:reviewer', () => ({ models: [], missing, chosen: HYDROGEN }))
    await open('ai')
    await says(why)
    expect((await modelField()).value).toBe(HYDROGEN.name)
    await openList()
    expect(optionTexts()).toEqual(['The agent’s own default', HYDROGEN.name])
    fireEvent.keyDown(await modelField(), { key: 'Escape' })
    server.on('GET /api/settings/models/:reviewer', () => ({ models: [HYDROGEN], chosen: HYDROGEN }))
    await press('Look again')
    await waitFor(() => expect(text()).not.toContain(why))
  })

  it('says of a saved model that it is gone', async () => {
    settings = { ...settings, reviewProvider: 'antigravity', antigravityModel: 'gemini-4-gone-low' }
    server.on('GET /api/settings/models/:reviewer', () => ({ models: [HYDROGEN], chosen: { id: 'gemini-4-gone-low', name: 'Gemini 4 Gone (Low)' } }))
    await open('ai')
    await waitFor(async () => expect((await modelField()).value).toBe('Gemini 4 Gone (Low)'))
    await openList()
    await waitFor(() => expect(optionTexts()).toContain('Gemini 4 Gone (Low)Not offered any more'))
  })

  it('says that the name of a Claude model stands for the newest', async () => {
    server.on('GET /api/settings/models/:reviewer', () => ({ models: [{ id: 'opus', name: 'Opus' }] }))
    await open('ai')
    await says('Each name stands for the newest model of its kind. When a newer one takes the name over, what was judged before is kept. “From the start” on the Review page judges it again.')
    fireEvent.click(await screen.findByRole('button', { name: /Model/ }))
    fireEvent.click(await screen.findByRole('option', { name: 'Opus' }))
    await waitFor(() => expect(sent('PUT /api/settings')).toEqual([{ claudeModel: 'opus' }]))
  })

  it('has no model to choose for a reviewer that has none', async () => {
    settings = { ...settings, reviewProvider: 'none' }
    await open('ai')
    await says('Batch size')
    expect(screen.queryByLabelText('Model')).toBeNull()
    expect(server.asked.filter(({ path }) => path.includes('/models/'))).toEqual([])
  })

  it('has the effort only for ChatGPT, with a way back to its own', async () => {
    settings = { ...settings, reviewProvider: 'codex', codexEffort: 'high', codexModel: 'gpt-5' }
    await open('ai')
    fireEvent.click(await screen.findByRole('button', { name: /Effort/ }))
    fireEvent.click(await screen.findByRole('option', { name: 'As set in ChatGPT itself' }))
    await waitFor(() => expect(sent('PUT /api/settings')).toEqual([{ codexEffort: '' }]))
  })

  it('saves the batch size with its button, or Enter', async () => {
    await open('ai')
    const input = await field('Batch size')
    act(() => input.focus())
    fireEvent.change(input, { target: { value: '100' } })
    expect(server.to('PUT /api/settings')).toEqual([])
    act(() => input.blur())
    await press('Save the batch size')
    await waitFor(() => expect(sent('PUT /api/settings')).toEqual([{ batchSize: 100 }]))
    await waitFor(() => expect(input.value).toBe('100'))
  })

  it('asks for a number when the field is empty', async () => {
    await open('ai')
    const input = await field('Batch size')
    act(() => input.focus())
    fireEvent.change(input, { target: { value: '' } })
    act(() => input.blur())
    await press('Save the batch size')
    await says('Type a number, 1 or more.')
    expect(server.to('PUT /api/settings')).toEqual([])
  })
})

it('says that another reviewer begins anew', async () => {
  await open('ai')
  await says('After a change of the review AI, the model or the effort, the next review judges again what was judged before.')
})

describe('the API keys', () => {
  it('sends one and forgets it', async () => {
    await open('ai')
    const input = await field('OpenAI key')
    expect(input.type).toBe('password')
    expect(input.value).toBe('')
    fireEvent.change(input, { target: { value: KEY } })
    await press('Save the OpenAI key')
    await waitFor(() => expect(sent('PUT /api/settings/keys/OPENAI_API_KEY')).toEqual([{ value: KEY }]))
    await waitFor(() => expect(input.value).toBe(''))
    await button('Remove the OpenAI key')
    expect(document.documentElement.outerHTML).not.toContain(KEY)
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(KEY)
  })

  it('shows how the saved one begins and ends, until another is typed', async () => {
    await open('ai')
    expect((await field('DeepL key')).placeholder).toBe('abc…')
    const input = await field('OpenAI key')
    expect(input.placeholder).toBe('')
    fireEvent.change(input, { target: { value: KEY } })
    await press('Save the OpenAI key')
    await waitFor(() => expect(input.placeholder).toBe('sk-…6789'))
    // It stands where a text would, and is none: nothing of it is sent.
    expect(input.value).toBe('')
    await press('Save the OpenAI key')
    await waitFor(() => expect(sent('PUT /api/settings/keys/OPENAI_API_KEY')).toEqual([{ value: KEY }, { value: '' }]))
  })

  it('says that one is from the environment, and shows it alike', async () => {
    settings = { ...settings, keys: { ...settings.keys, OPENAI_API_KEY: { state: 'environment', hint: 'sk-…a1b2' } } }
    await open('ai')
    expect((await field('OpenAI key')).placeholder).toBe('sk-…a1b2')
    expect(text()).toContain('set outside of polyglots, by your computer’s environment')
  })

  it('asks before one is removed', async () => {
    await open('ai')
    await press('Remove the DeepL key')
    expect(server.to('DELETE /api/settings/keys/DEEPL_API_KEY')).toEqual([])
    await press('Remove it')
    await waitFor(() => expect(server.to('DELETE /api/settings/keys/DEEPL_API_KEY')).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove the DeepL key' })).toBeNull())
  })

  it('says that one is needed by the engine', async () => {
    settings = { ...settings, defaultDraftEngine: 'openai' }
    await open('ai')
    await says('OpenAI cannot translate without a key.')
  })
})

describe('the folder for the files', () => {
  async function openFolder(name: string) {
    fireEvent.click(await screen.findByRole('button', { name: /Open a folder in it/ }))
    fireEvent.click(await screen.findByRole('option', { name }))
  }

  it('is chosen by walking, and by its id', async () => {
    await open('files')
    await press('Choose another folder')
    await dialogSays('/home/me')
    await openFolder('Music')
    await dialogSays('Music cannot be opened.')
    // Back to the last one that could be.
    await press('Go up')
    await waitFor(() => expect(asks()).not.toContain('Music cannot be opened.'))
    await openFolder('Work')
    await dialogSays('/home/me/Work')
    await dialogSays('There is no folder in this one.')
    await press('Use this folder')
    await waitFor(() => expect(sent('PUT /api/settings/folder')).toEqual([{ id: 'work' }]))
    await button('Use the usual folder')
    expect(screen.queryByRole('button', { name: 'Use this folder' })).toBeNull()
  })

  it('says when a folder has more in it than the list', async () => {
    server.on('GET /api/settings/folders', () => ({ ...HOME, isCut: true }))
    await open('files')
    await press('Choose another folder')
    await dialogSays('This folder has more in it than the list shows.')
  })

  it('offers another when the one of the settings cannot be used', async () => {
    server.refuse('GET /api/settings/folder', 500, 'The folder for your files, /mnt/gone, cannot be used.')
    await open('files')
    await says('/mnt/gone')
    await press('Choose another folder')
    await button('Use this folder')
  })
})

describe('the replies', () => {
  it('edits a template, and keeps what is written while another part is open', async () => {
    await open('replies')
    const input = await field('Approved')
    expect(input.value).toBe('Merhaba')
    fireEvent.change(input, { target: { value: 'Selam <b>' } })
    await says('Not saved yet.')
    fireEvent.click(tab('Files'))
    await says('/home/me/polyglots')
    fireEvent.click(tab('Replies'))
    expect((await field('Approved')).value).toBe('Selam <b>')
    await press('Save the template')
    await waitFor(() => expect(sent('PUT /api/settings/templates/approved')).toEqual([{ locale: 'tr', text: 'Selam <b>' }]))
    await waitFor(async () => expect((await field('What you would post')).value).toBe('problems: Selam <b>'))
    fireEvent.click(screen.getByRole('radio', { name: 'Nothing was found' }))
    expect((await field('What you would post')).value).toBe('clean: Selam <b>')
    // What another window saves is shown: no old draft stands over it.
    templates = { ...templates, templates: [template('approved', 'from elsewhere')] }
    server.tell('settings')
    await waitFor(async () => expect((await field('Approved')).value).toBe('from elsewhere'))
  })

  it('asks before it puts the original back', async () => {
    await open('replies')
    await press('Use the original text')
    await press('Use the original')
    await waitFor(async () => expect((await field('Approved')).value).toBe('the original'))
    expect(sent('POST /api/settings/templates/approved/reset')).toEqual([{ locale: 'tr' }])
    expect(screen.queryByRole('button', { name: 'Use the original text' })).toBeNull()
  })

  it('makes the first one, and shows it', async () => {
    templates = { locale: 'tr', templates: [], starters: ['approved', 'declined'] }
    await open('replies')
    await says('There is no reply template for your locale yet.')
    await press('Add a reply for a refusal')
    expect((await field('Declined')).value).toBe('starter of declined')
    expect(sent('POST /api/settings/templates/declined')).toEqual([{ locale: 'tr' }])
  })

  it('removes one after a question', async () => {
    await open('replies')
    await press('Remove the template')
    await press('Remove it')
    await waitFor(() => expect(server.to('DELETE /api/settings/templates/approved').map(({ path }) => path)).toEqual(['/api/settings/templates/approved?locale=tr']))
    await says('There is no reply template for your locale yet.')
  })

  it('wants a locale first', async () => {
    templates = { templates: [], starters: [] }
    await open('replies')
    await says('Choose your locale first')
  })

  it('keeps a user name that was refused, to be put right', async () => {
    server.refuse('PUT /api/settings', 400, 'A WordPress.org user name has only letters.')
    await open('replies')
    const input = await field('WordPress.org user name')
    fireEvent.change(input, { target: { value: 'a b' } })
    await press('Save the user name')
    await says('has only letters')
    expect(input.value).toBe('a b')
    server.allow('PUT /api/settings')
    fireEvent.change(input, { target: { value: ' ab ' } })
    await press('Save the user name')
    await waitFor(() => expect(sent('PUT /api/settings')[1]).toEqual({ wporgUsername: 'ab' }))
    await waitFor(() => expect(input.value).toBe('ab'))
  })
})

describe('the app', () => {
  it('has the start at sign-in off until it is asked for', async () => {
    await open('app')
    const start = await screen.findByRole<HTMLInputElement>('switch', { name: 'Start polyglots when I sign in' })
    expect(start.checked).toBe(false)
    expect(text()).not.toContain('does not work yet')
    fireEvent.click(start)
    await waitFor(() => expect(sent('PUT /api/settings')).toEqual([{ startAtSignIn: true }]))
    await waitFor(() => expect(start.checked).toBe(true))
  })

  it('says why it could not have polyglots start with the sign-in, and leaves the switch as it was', async () => {
    await open('app')
    const start = await screen.findByRole<HTMLInputElement>('switch', { name: 'Start polyglots when I sign in' })
    server.refuse('PUT /api/settings', 500, 'polyglots could not add itself to what starts when you sign in.')
    fireEvent.click(start)
    expect(await screen.findByText(/could not add itself to what starts/)).toBeDefined()
    expect(start.checked).toBe(false)
  })

  // No screen of a run asks: the switch is for what the terminal does.
  it('says where polyglots offers to report a problem, and where it does not', async () => {
    await open('app')
    const field = await screen.findByRole('switch', { name: 'Offer to report a problem' })
    const about = document.getElementById(field.getAttribute('aria-describedby')!.split(' ')[0]!)!.textContent
    expect(about).toContain('For the terminal app and the commands')
    expect(about).toContain('A run that you start in this window is not asked about')
  })

  it('saves whether to ask about a report as the word that the config has', async () => {
    await open('app')
    fireEvent.click(await screen.findByRole('switch', { name: 'Offer to report a problem' }))
    await waitFor(() => expect(sent('PUT /api/settings')).toEqual([{ problemReports: 'never' }]))
  })

  it('shows what is sent', async () => {
    await open('app')
    await press('See what is sent')
    expect((await field('All that is sent')).value).toContain('"reviews": 12')
  })
})

describe('About', () => {
  it('has the version, the folders and the licences', async () => {
    await open('about')
    await says('Version 1.16.0')
    await press('Show the data folder')
    await waitFor(() => expect(sent('POST /api/settings/reveal')).toEqual([{ folder: 'data' }]))
    await press('Show the licences of other software')
    expect((await field('Who made what, and on which terms')).value).toBe('React, MIT')
    for (const link of within(screen.getByRole('tabpanel')).getAllByRole('link')) expect([link.getAttribute('target'), link.getAttribute('rel')]).toEqual(['_blank', 'noopener noreferrer'])
  })
})

// N-60: a person who never opens a terminal cannot follow a command.
describe('the words', () => {
  it('name no command in any part, with everything that can be wrong', async () => {
    settings = { ...settings, reviewProvider: 'local', defaultDraftEngine: 'local', batchLimit: 10, batchAdvised: 25, keys: { DEEPL_API_KEY: { state: 'unknown' }, OPENAI_API_KEY: { state: 'environment', hint: 'sk-…a1b2' } } }
    localModel = { state: 'missing', model: 'qwen3:8b', isOffered: { reviewer: true, engine: true } }
    await open()
    for (const [name, words] of [['Locale', 'Your locale'], ['AI', 'Machine translation'], ['Files', 'usual folder'], ['Replies', 'Reply templates'], ['App', 'usage totals'], ['About', 'Version']] as const) {
      fireEvent.click(tab(name))
      await says(words)
      expect(text()).not.toMatch(COMMAND)
    }
  })
})
