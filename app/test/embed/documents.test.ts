// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { demoPayloads } from '../../src/stats/demo.js'
import { TOKEN_KEY } from '../../web/lib/session.js'

// The two documents as the frame runs them: each asks the server with the token
// of the page, and shows what comes or why nothing does.

const demo = demoPayloads()
let asked: Array<[path: string, token: string | null]>
let answer: (path: string) => Response
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  vi.resetModules()
  localStorage.setItem(TOKEN_KEY, 'T1')
  document.head.innerHTML = ''
  document.body.innerHTML = '<div id="root"></div><div id="tip" role="tooltip" hidden></div>'
  asked = []
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    asked.push([path, new Headers(init.headers).get('x-polyglots-session')])
    return answer(path)
  })
})
afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.unstubAllGlobals()
})
const root = () => document.getElementById('root')!

it('the statistics show why they did not come, as text, and try again by a button', async () => {
  answer = () => json({ message: 'Not <img src=x> now.' }, 503)
  await import('../../web/embed/stats/main.js')
  await vi.waitFor(() => expect(root().querySelector('[role="alert"]')?.textContent).toBe('Not <img src=x> now.'))
  expect(root().querySelector('img')).toBeNull()
  answer = () => json(demo.all)
  root().querySelector('button')!.click()
  await vi.waitFor(() => expect(root().querySelector('.card')).not.toBeNull())
  expect(asked).toEqual([['/api/stats?range=all', 'T1'], ['/api/stats?range=all', 'T1']])
  answer = () => json({ message: 'busy' }, 503)
  root().querySelector<HTMLElement>('[data-range="30d"]')!.click()
  await vi.waitFor(() => expect(root().querySelector<HTMLElement>('.busy')!.hidden).toBe(false))
  expect(asked.at(-1)).toEqual(['/api/stats?range=30d', 'T1'])
})

it('the glossary shows its terms, with the settings of the editor', async () => {
  answer = (path) => (path === '/api/glossary/settings' ? json({ density: 'compact' }) : json({ mode: 'db', locale: 'tr', stamp: 's', localEdits: 0, rows: [{ term: 'post', pos: 'noun', translation: 'yazı', notes: '', origin: 'wporg' }] }))
  await import('../../web/embed/glossary/main.js')
  await vi.waitFor(() => expect(root().querySelector('td[data-field="translation"]')?.textContent).toBe('yazı'))
  expect(root().querySelector('.ge')!.classList.contains('ge-compact')).toBe(true)
  expect(asked.map(([path, token]) => [path, token]).sort()).toEqual([['/api/glossary', 'T1'], ['/api/glossary/settings', 'T1']])
})

it('the glossary says why it did not come', async () => {
  answer = () => json({ message: 'Choose your locale first.' }, 409)
  await import('../../web/embed/glossary/main.js')
  await vi.waitFor(() => expect(root().querySelector('[role="alert"]')?.textContent).toBe('Choose your locale first.'))
})
