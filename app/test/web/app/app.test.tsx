// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../../web/app/App.js'
import { SECTIONS } from '../../../web/app/nav.js'
import { session, TOKEN_KEY } from '../../../web/lib/session.js'
import { applyStoredTheme, THEME_KEY } from '../../../web/lib/theme.js'
import { keepFramesEmpty, json, notFound, openStream, otherTabStores, serve, type Asked } from '../helpers.js'

let asked: Asked[]
let claim: () => Response
let info: () => Response | Promise<Response>

const INFO = {
  version: '1.16.0', locale: 'tr', reviewer: 'claude',
  setup: { steps: { locale: 'done', provider: 'done', keys: 'done', glossary: 'done', memory: 'done', rules: 'done' }, done: 6, total: 6 },
}

beforeEach(() => {
  // The gallery has one.
  keepFramesEmpty()
  localStorage.clear()
  localStorage.setItem(TOKEN_KEY, 'T1')
  history.replaceState(null, '', '/')
  info = () => json(INFO)
  claim = () => json({ pending: true, server: 'S1' }, 202)
  asked = serve(({ path, signal }) => {
    if (path.startsWith('/api/events')) return openStream(signal).response
    if (path === '/api/session/request') return json({ opened: true, number: '482913', server: 'S1' })
    if (path === '/api/session/claim') return claim()
    if (path === '/api/session/requests') return json({ requests: [] })
    // Each screen asks for things of its own, which are none of the shell's.
    return path === '/api/system/info' ? info() : notFound()
  })
  applyStoredTheme()
})
afterEach(() => {
  cleanup()
  session.end()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(path = '/') {
  history.replaceState(null, '', path)
  await session.start()
  const page = render(<App />)
  // What the shell asks for at the start.
  await act(async () => {})
  return page
}
const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key, code: `Key${key.toUpperCase()}` })
const main = () => screen.getByRole('main')
const current = () => within(screen.getByRole('navigation')).queryAllByRole('link').filter((a) => a.hasAttribute('aria-current')).map((a) => a.textContent)

describe('the sections', () => {
  it('are these, in this order, each with its letter', async () => {
    await open()
    const links = within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('link')
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Homeh', '/'], ['Reviewr', '/review'], ['Translatet', '/translate'], ['Fetchf', '/fetch'],
      ['Statisticss', '/stats'], ['Glossaryg', '/glossary'], ['Settingsc', '/settings'],
    ])
  })

  it.each(SECTIONS.map((s) => [s.key, s.path, s.label] as const))('open with the letter %s: %s', async (key, path, label) => {
    await open(path === '/' ? '/review' : '/')
    press(key)
    expect(location.pathname).toBe(path)
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe(label)
    expect(current()).toEqual([`${label}${key}`])
    expect(document.title).toBe(`${label} · polyglots`)
  })

  it('open with a click, and the page has the focus then, so reading and Tab go on from there', async () => {
    await open()
    fireEvent.click(within(screen.getByRole('navigation')).getByRole('link', { name: 'Fetch' }))
    expect(location.pathname).toBe('/fetch')
    expect(document.activeElement).toBe(main())
    // And the letters go on working.
    press('g')
    expect(location.pathname).toBe('/glossary')
  })

  it('stay marked on a page inside them', async () => {
    await open('/review/12')
    expect(current()).toEqual(['Reviewr'])
  })

  it('do not have the setup, which opens at its own address', async () => {
    await open('/setup')
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe('Set up polyglots')
    expect(current()).toEqual([])
  })

  it('say so of an address that is nothing, and lead home', async () => {
    await open('/nothing')
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe('There is nothing here')
    fireEvent.click(within(main()).getByRole('link', { name: 'Go home' }))
    expect(location.pathname).toBe('/')
  })

  it('have the gallery of components at its address, without an entry for it', async () => {
    await open('/_ui')
    expect(document.title).toBe('WooCommerce, development · Components · polyglots')
    expect(within(main()).getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(current()).toEqual([])
    expect(within(main()).getAllByRole('button').length).toBeGreaterThan(10)
  })
})

describe('the gallery', () => {
  it('has what is a page of its own on one, and what a run has on another, with a key each once', async () => {
    await open('/_ui')
    fireEvent.click(within(main()).getByRole('link', { name: 'What a run has' }))
    expect(location.pathname).toBe('/_ui/runs')
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe('What a run has')
    expect(within(main()).getAllByRole('button', { name: 'Pause' }).length).toBeGreaterThan(1)
    fireEvent.click(within(main()).getByRole('link', { name: 'All components' }))
    fireEvent.click(within(main()).getByRole('link', { name: 'An empty page' }))
    expect(within(main()).getAllByRole('heading').map((h) => h.tagName)).toEqual(['H1'])
    expect(main().textContent).toContain('482 913')
  })
})

// The page is written in English, from the left. React Aria would follow the
// browser, and give each list and each word of its own another way.
describe('in a browser that speaks Arabic', () => {
  const speak = (language: string | undefined) => {
    if (language === undefined) Reflect.deleteProperty(navigator, 'language')
    else Object.defineProperty(navigator, 'language', { value: language, configurable: true })
    window.dispatchEvent(new Event('languagechange'))
  }
  afterEach(() => act(() => speak(undefined)))

  it('a list goes the way of the page, and every word is English', async () => {
    await open('/_ui')
    act(() => speak('ar'))
    fireEvent.click(screen.getAllByRole('button', { name: /Review AI/ })[0]!)
    await screen.findByRole('listbox')
    expect([...document.querySelectorAll('[dir="rtl"]')]).toEqual([])
    const words = [...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')!).join(' ')
    expect(words).not.toMatch(/\p{Script=Arabic}/u)
  })
})

describe('the list of keys', () => {
  it('opens with ?, has what works now, and lets no letter through', async () => {
    await open('/_ui')
    fireEvent.keyDown(document.body, { key: '?', code: 'Minus', shiftKey: true })
    const dialog = screen.getByRole('dialog', { name: 'Keys' })
    const text = dialog.textContent!
    for (const { label } of SECTIONS) expect(text).toContain(label)
    // A key of the screen, which the shell knows nothing of.
    expect(text).toContain('Pause')
    press('r')
    expect(location.pathname).toBe('/_ui')
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    press('r')
    expect(location.pathname).toBe('/review')
  })

  it('opens with the button under the page', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'All keys' }))
    expect(screen.getByRole('dialog', { name: 'Keys' })).toBeDefined()
  })
})

// The mockup has it under the page, beside the list of keys.
describe('the letter l', () => {
  it('leads to where the locale is changed, from every page, and stands under each', async () => {
    await open('/review')
    await screen.findByRole('link', { name: /Türkçe/ })
    press('l')
    expect(location.pathname).toBe('/settings')
    fireEvent.click(screen.getByRole('button', { name: 'Change locale' }))
    fireEvent.click(screen.getByRole('button', { name: 'All keys' }))
    const everywhere = screen.getByRole('heading', { name: 'Everywhere' }).parentElement!
    expect(everywhere.textContent).toBe('Everywhere?All keyslChange locale')
  })

  it('leads to the setup while there is none', async () => {
    const { locale: _, ...without } = INFO
    info = () => json(without)
    await open()
    await screen.findByRole('link', { name: 'No locale yet' })
    press('l')
    expect(location.pathname).toBe('/setup')
  })
})

describe('the end of the sidebar', () => {
  it('has the locale, and leads to where it is changed', async () => {
    await open()
    const locale = await screen.findByRole('link', { name: /Türkçe/ })
    expect(locale.textContent).toBe('Türkçetr')
    expect(locale.getAttribute('href')).toBe('/settings')
  })

  it('says so when there is no locale yet', async () => {
    const { locale: _, ...without } = INFO
    info = () => json(without)
    await open()
    expect((await screen.findByRole('link', { name: 'No locale yet' })).getAttribute('href')).toBe('/setup')
  })

  it('switches the theme', async () => {
    await open()
    const themes = within(screen.getByRole('radiogroup', { name: 'Theme' })).getAllByRole('radio')
    // Only an icon is seen.
    expect(themes.map((b) => b.getAttribute('title'))).toEqual(['Light', 'Dark', 'As your computer has it'])
    expect(themes.map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-checked')])).toEqual([['Light', 'false'], ['Dark', 'false'], ['As your computer has it', 'true']])
    fireEvent.click(themes[1]!)
    expect([document.documentElement.dataset.theme, localStorage.getItem(THEME_KEY)]).toEqual(['dark', 'dark'])
    // Pressed again it stays: there is always one.
    fireEvent.click(themes[1]!)
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})

describe('a page that is not signed in', () => {
  it('waits calmly, says after a moment what to do, and goes on where it was', async () => {
    vi.useFakeTimers()
    localStorage.removeItem(TOKEN_KEY)
    await open('/glossary')
    expect(screen.getByRole('main').textContent).toBe('Signing in…482 913A tab opens in your browser. If it asks, check that it shows this number, and choose Allow.')
    expect(screen.queryByRole('navigation')).toBeNull()
    fireEvent.keyDown(document.body, { key: 'r', code: 'KeyR' })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(screen.getByRole('main').textContent).toContain('If nothing opens, open polyglots from its shortcut, or run polyglots serve --open.')
    await act(() => vi.advanceTimersByTimeAsync(100_000))
    expect(new Set(asked.map((a) => a.path))).toEqual(new Set(['/api/session/request', '/api/session/claim']))
    expect(asked.filter((a) => a.path === '/api/session/request')).toHaveLength(1)
    await act(async () => otherTabStores(TOKEN_KEY, 'T2'))
    expect(location.pathname).toBe('/glossary')
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe('Glossary')
  })

  it('says at once what to do when no tab comes', async () => {
    localStorage.removeItem(TOKEN_KEY)
    serve(({ path }) => (path === '/api/session/claim' ? json({ pending: true, server: 'S1' }, 202) : json({ opened: false, number: '482913', server: 'S1' })))
    await open()
    // A page that is open already can still let it in.
    expect(screen.getByRole('main').textContent).toContain('482 913')
    expect(screen.getByRole('main').textContent).toContain('open polyglots from its shortcut')
  })

  it.each([
    ['was not allowed', 403, 1100],
    ['ran out', 404, 9000],
  ])('says that the sign-in %s, and tries again when it is told to', async (words, status, after) => {
    vi.useFakeTimers()
    localStorage.removeItem(TOKEN_KEY)
    claim = () => json({ message: 'no' }, status)
    await open()
    await act(() => vi.advanceTimersByTimeAsync(after))
    const text = screen.getByRole('main').textContent!
    expect(text).toContain(words)
    expect(text).toContain('polyglots serve --open')
    expect(text).not.toContain('A tab opens')
    claim = () => json({ pending: true, server: 'S1' }, 202)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await act(() => vi.advanceTimersByTimeAsync(2100))
    expect(screen.getByRole('main').textContent).toBe('Signing in…482 913A tab opens in your browser. If it asks, check that it shows this number, and choose Allow.')
  })

  it('has no number to look for when there is none', async () => {
    localStorage.removeItem(TOKEN_KEY)
    serve(() => json({ message: 'too many' }, 429))
    await open()
    expect(screen.getByRole('main').textContent).toBe('Signing in…A tab opens to sign this window in.')
  })

  it('is what an open page becomes when the server was started again', async () => {
    info = () => json({ message: 'Open polyglots from its shortcut.' }, 401)
    await open('/stats')
    await waitFor(() => expect(screen.getByRole('main').textContent).toContain('Signing in…'))
    expect(asked.filter((a) => a.path === '/api/session/request')).toHaveLength(1)
    expect(location.pathname).toBe('/stats')
  })
})

// A file that misses its target would replace the application with itself.
it('does not let the browser open a file that is dropped beside the target', async () => {
  await open()
  const over = Object.assign(new Event('dragover', { bubbles: true, cancelable: true }), { dataTransfer: { types: ['Files'], dropEffect: 'copy' } })
  document.body.dispatchEvent(over)
  expect([over.defaultPrevented, over.dataTransfer.dropEffect]).toEqual([true, 'none'])
  const dropped = Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: { types: ['Files'] } })
  document.body.dispatchEvent(dropped)
  expect(dropped.defaultPrevented).toBe(true)
  // Words dragged into a field go on as ever.
  const words = Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: { types: ['text/plain'] } })
  document.body.dispatchEvent(words)
  expect(words.defaultPrevented).toBe(false)
})
