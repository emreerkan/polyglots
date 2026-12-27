// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startEmbedded } from '../../../web/lib/embed.js'
import { TOKEN_KEY } from '../../../web/lib/session.js'
import { THEME_KEY } from '../../../web/lib/theme.js'
import { json, otherTabStores, serve } from '../helpers.js'

// What a document in a frame has from the page around it.

let told: unknown[]
let resized: () => void
let stop: () => void = () => {}
const parentOf = (value: unknown) => Object.defineProperty(window, 'parent', { value, configurable: true })
const shell = { postMessage: (message: unknown, to: string) => void told.push([message, to]) }

beforeEach(() => {
  told = []
  localStorage.clear()
  document.body.innerHTML = '<input><p tabindex="-1">text</p>'
  parentOf(shell)
  vi.stubGlobal('ResizeObserver', class {
    constructor(hear: () => void) { resized = hear }
    observe() {}
    disconnect() {}
  })
})
afterEach(() => {
  stop()
  parentOf(window)
  vi.unstubAllGlobals()
})

const start = () => {
  const embedded = startEmbedded()
  stop = embedded.end
  return embedded
}
const height = (value: number) => vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue({ height: value } as DOMRect)

describe('a document in a frame', () => {
  it('asks with the token that the page has stored, the one of now, and asks for no sign-in', async () => {
    const asked = serve(() => json({ version: '1' }))
    const { api } = start()
    localStorage.setItem(TOKEN_KEY, 'T1')
    await api.get('/api/stats')
    // The page was signed in again.
    localStorage.setItem(TOKEN_KEY, 'T2')
    await api.get('/api/stats')
    expect(asked.map(({ path, headers }) => [path, headers.get('x-polyglots-session')])).toEqual([['/api/stats', 'T1'], ['/api/stats', 'T2']])
  })

  it('is refused like the page, in words to show, and leaves the sign-in to the page', async () => {
    localStorage.setItem(TOKEN_KEY, 'T1')
    const asked = serve(() => json({ message: 'Open polyglots from its shortcut.' }, 401))
    await expect(start().api.get('/api/stats')).rejects.toThrow('Open polyglots from its shortcut.')
    expect(asked).toHaveLength(1)
    expect(localStorage.getItem(TOKEN_KEY)).toBe('T1')
  })

  it('has the theme of the page, and follows it', () => {
    localStorage.setItem(THEME_KEY, 'dark')
    start()
    expect(document.documentElement.dataset.theme).toBe('dark')
    otherTabStores(THEME_KEY, 'light')
    expect(document.documentElement.dataset.theme).toBe('light')
    otherTabStores(THEME_KEY, 'nonsense')
    expect(document.documentElement.dataset.theme).toBe('auto')
  })

  it('says how high it is, at once and when that changes, to its own origin alone', () => {
    const rect = height(120.2)
    start()
    expect(told).toEqual([[{ polyglots: 'height', height: 121 }, location.origin]])
    resized()
    expect(told).toHaveLength(1)
    height(80)
    resized()
    expect(told.at(-1)).toEqual([{ polyglots: 'height', height: 80 }, location.origin])
    rect.mockRestore()
  })

  it('hands on the keys that it does not use itself', () => {
    start()
    told = []
    const press = (on: Element, init: KeyboardEventInit) => on.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
    const [input, p] = [document.querySelector('input')!, document.querySelector('p')!]
    p.focus()
    press(p, { key: 'r', code: 'KeyR' })
    press(p, { key: '?', code: 'Slash', shiftKey: true })
    // The place of r on a Cyrillic keyboard.
    press(p, { key: 'к', code: 'KeyR' })
    expect(told.map((one) => (one as [unknown])[0])).toEqual([{ polyglots: 'key', key: 'r' }, { polyglots: 'key', key: '?' }, { polyglots: 'key', key: 'r' }])
    told = []
    press(p, { key: 'r', code: 'KeyR', metaKey: true })
    const taken = (event: Event) => event.preventDefault()
    p.addEventListener('keydown', taken)
    press(p, { key: 's', code: 'KeyS' })
    input.focus()
    press(input, { key: 'r', code: 'KeyR' })
    expect(told).toEqual([])
  })

  it('works opened by itself, where there is nobody to tell', () => {
    parentOf(window)
    const post = vi.spyOn(window, 'postMessage')
    start()
    expect(post).not.toHaveBeenCalled()
  })
})
