// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateAnswer, VersionInfo } from '../../../src/serve/api-types.js'
import { App } from '../../../web/app/App.js'
import { expectVersion } from '../../../web/app/connection.js'
import { forgetVersion, UPDATE_KEY } from '../../../web/app/versions.js'
import { session, TOKEN_KEY } from '../../../web/lib/session.js'
import { COMMAND } from '../command-words.js'
import { fakeRuns, type FakeRuns } from '../fake-runs.js'

// What the whole page says of the server: that it stops, that it is gone, and
// that there is another version of it.

const PAGE = 'https://ada.tools/polyglots/docs/install/#update'
let server: FakeRuns
let version: VersionInfo
let update: UpdateAnswer

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(TOKEN_KEY, 'T1')
  forgetVersion()
  expectVersion(undefined)
  server = fakeRuns()
  version = { version: '1.16.0' }
  update = { page: PAGE }
  server.on('GET /api/system/version', () => version)
  server.on('GET /api/system/update', () => update)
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
  await waitFor(() => expect(server.to('GET /api/system/version')).not.toHaveLength(0))
  await act(async () => {})
}
const text = () => screen.getByRole('main').textContent!
const become = async (next: VersionInfo, kind: 'setup' | 'jobs' = 'setup') => {
  version = next
  await act(async () => server.tell(kind))
}

describe('the server', () => {
  it('says that it stops, on whatever screen the person is', async () => {
    await open('/settings')
    await act(async () => server.stop())
    await screen.findByText('polyglots is stopping')
    expect(text()).not.toMatch(COMMAND)
  })

  it('is said to be gone when nobody answers, and the notice goes when it is back', async () => {
    await open()
    const answers = globalThis.fetch
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch') })
    await act(async () => server.dropStreams())
    await screen.findByText('polyglots is not running', undefined, { timeout: 5000 })
    expect(text()).toMatch(/shortcut/)
    expect(text()).not.toMatch(COMMAND)
    vi.stubGlobal('fetch', answers)
    await waitFor(() => expect(text()).not.toContain('polyglots is not running'), { timeout: 8000 })
  })
})

describe('a version that is installed', () => {
  it('waits for the runs, and then for the person', async () => {
    await open()
    expect(text()).not.toContain('1.17.0')
    await become({ version: '1.16.0', installed: { version: '1.17.0', waitsFor: 'runs' } })
    await screen.findByText('polyglots 1.17.0 is installed')
    expect(text()).toContain('The update takes effect when the runs end and you start polyglots again.')
    // It stays for as long as it is so.
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    await become({ version: '1.16.0', installed: { version: '1.17.0', waitsFor: 'work' } })
    await waitFor(() => expect(text()).toContain('when polyglots has finished what it is doing'))
    await become({ version: '1.16.0', installed: { version: '1.17.0' } }, 'jobs')
    await waitFor(() => expect(text()).toContain('Start polyglots again, the way you started it before, to use it.'))
    expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull()
  })

  // The window has the page of the old one, which asks a server that may have
  // other answers.
  it('that has taken over asks a window from before to load the page again', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    await open()
    await become({ version: '1.17.0' })
    await screen.findByText('polyglots was updated to 1.17.0')
    fireEvent.click(screen.getByRole('button', { name: 'Load it again' }))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('is started with a button, which waits for the runs', async () => {
    server.on('POST /api/system/restart', () => ({ restarting: true }))
    await open()
    await become({ version: '1.16.0', installed: { version: '1.17.0', canRestart: true, waitsFor: 'runs' } })
    await screen.findByText('polyglots 1.17.0 is installed')
    expect(text()).toContain('You can restart polyglots when the runs have ended.')
    expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull()
    await become({ version: '1.16.0', installed: { version: '1.17.0', canRestart: true } }, 'jobs')
    fireEvent.click(await screen.findByRole('button', { name: 'Restart' }))
    await waitFor(() => expect(server.to('POST /api/system/restart')).toHaveLength(1))
    await become({ version: '1.16.0', installed: { version: '1.17.0', canRestart: true, isStarting: true } })
    await waitFor(() => expect(text()).toContain('polyglots 1.17.0 is starting'))
    expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull()
    await become({ version: '1.16.0', installed: { version: '1.17.0', canRestart: true, hasFailed: true } })
    await waitFor(() => expect(text()).toContain('It has not started, so polyglots 1.16.0 goes on.'))
    expect(screen.getByRole('button', { name: 'Restart' })).toBeTruthy()
    expect(text()).not.toMatch(COMMAND)
  })

  it('says of a refusal only until the server says something new', async () => {
    server.refuse('POST /api/system/restart', 409, 'A run is going.')
    await open()
    await become({ version: '1.16.0', installed: { version: '1.17.0', canRestart: true } })
    fireEvent.click(await screen.findByRole('button', { name: 'Restart' }))
    await waitFor(() => expect(text()).toContain('A run is going.'))
    await become({ version: '1.16.0', installed: { version: '1.17.0', canRestart: true } }, 'jobs')
    await waitFor(() => expect(text()).not.toContain('A run is going.'))
  })

  it('is still said to be starting while neither of the two answers', async () => {
    await open()
    await become({ version: '1.16.0', installed: { version: '1.17.0', canRestart: true, isStarting: true } })
    await screen.findByText('polyglots 1.17.0 is starting')
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch') })
    await act(async () => server.dropStreams())
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(screen.getAllByText('polyglots 1.17.0 is starting')).toHaveLength(1)
    expect(text()).not.toMatch(/not running|is stopping|still running/)
  })

  it('can be another build with the same number, which is said to be one', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    version = { version: '1.17.0+7', built: 1 }
    await open()
    await become({ version: '1.17.0+7', built: 1, installed: { version: '1.17.0+7', canRestart: true } })
    await screen.findByText('A newer build of polyglots 1.17.0+7 is there')
    expect(text()).toContain('The build before it is still running.')
    await act(async () => session.end())
    cleanup()
    localStorage.setItem(TOKEN_KEY, 'T1')
    version = { version: '1.17.0+7', built: 2 }
    await open()
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('offers no restart of a server that is gone', async () => {
    await open()
    await become({ version: '1.16.0', installed: { version: '1.17.0', canRestart: true } })
    await screen.findByRole('button', { name: 'Restart' })
    await act(async () => server.stop())
    await screen.findByText('polyglots is stopping')
    expect(text()).not.toContain('is installed')
  })

  // It has been signed in again before, for another reason, and there can be
  // words in its fields by now.
  it('does not load a window by itself that kept its screens', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    await open()
    await act(async () => session.end())
    cleanup()
    localStorage.setItem(TOKEN_KEY, 'T1')
    await open()
    await become({ version: '1.17.0' })
    await screen.findByText('polyglots was updated to 1.17.0')
    expect(reload).not.toHaveBeenCalled()
  })

  // Its screens were taken away for the sign-in, so there are no words in a
  // field that a load could lose.
  it('that has taken over is loaded by itself in a window that had to sign in again', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    await open()
    await act(async () => session.end())
    cleanup()
    localStorage.setItem(TOKEN_KEY, 'T1')
    version = { version: '1.17.0' }
    await open()
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(text()).not.toContain('was updated')
  })

  it('is no news to a window that has it from the start', async () => {
    version = { version: '1.17.0' }
    await open()
    expect(text()).not.toContain('1.17.0')
  })
})

describe('a version that is out', () => {
  it('is told of with the way to the page that says how, no command, until it is closed', async () => {
    update = { latest: '1.17.0', page: PAGE }
    await open('/review')
    await screen.findByText('polyglots 1.17.0 is out')
    expect(text()).toContain('You have 1.16.0.')
    expect(screen.getByRole('link', { name: /^How to update/ }).getAttribute('href')).toBe(PAGE)
    expect(text()).not.toMatch(COMMAND)
    expect(text()).not.toMatch(/curl|powershell|terminal/i)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(text()).not.toContain('1.17.0'))
    expect(localStorage.getItem(UPDATE_KEY)).toBe('1.17.0')
    cleanup()
    await open()
    await waitFor(() => expect(server.to('GET /api/system/update')).toHaveLength(2))
    expect(text()).not.toContain('is out')
  })

  it('is not told of while the server stops, as it may be the one that comes', async () => {
    update = { latest: '1.17.0', page: PAGE }
    await open()
    await screen.findByText('polyglots 1.17.0 is out')
    await act(async () => server.stop())
    await screen.findByText('polyglots is stopping')
    expect(text()).not.toContain('is out')
  })

  it('that comes after one that was closed is told of again', async () => {
    localStorage.setItem(UPDATE_KEY, '1.17.0')
    update = { latest: '1.18.0', page: PAGE }
    await open()
    await screen.findByText('polyglots 1.18.0 is out')
  })

  it('is asked about again when the person has switched that on or off', async () => {
    await open()
    update = { latest: '1.17.0', page: PAGE }
    await act(async () => server.tell('settings'))
    await screen.findByText('polyglots 1.17.0 is out')
  })
})
