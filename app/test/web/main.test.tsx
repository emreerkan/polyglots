// @vitest-environment happy-dom
// The address the server has. At localhost the page only goes there.
// @vitest-environment-options { "url": "http://127.0.0.1:29118/" }
import { act, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TOKEN_KEY } from '../../web/lib/session.js'
import { json, notFound, openStream, serve } from './helpers.js'

afterEach(() => vi.unstubAllGlobals())

it('opens with a code: the theme, the session and the first screen, and no code left in the address', async () => {
  localStorage.setItem('polyglots-theme', 'dark')
  history.replaceState(null, '', '/auth?code=once')
  document.body.innerHTML = '<div id="root"></div>'
  serve(({ path, signal }) => {
    if (path === '/api/session') return json({ token: 'T1' })
    if (path === '/api/session/requests') return json({ requests: [] })
    return path.startsWith('/api/events') ? openStream(signal).response : notFound()
  })
  const register = vi.fn(async () => {})
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register } })
  await act(() => import('../../web/main.js'))
  // Asked for past the browser's own cache, so that an old one cannot stay.
  expect(register).toHaveBeenCalledWith('/sw.js', { updateViaCache: 'none' })
  expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Home')
  expect([location.pathname + location.search, localStorage.getItem(TOKEN_KEY), document.documentElement.dataset.theme]).toEqual(['/', 'T1', 'dark'])
})
