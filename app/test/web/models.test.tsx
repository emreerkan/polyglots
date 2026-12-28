// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { fakeRuns, type FakeRuns } from './fake-runs.js'

// Before a run is started: which AI does it, with which model, and where to
// change that. A slow model turns minutes into hours.

let server: FakeRuns
beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
  server.info = { ...server.info, reviewer: 'antigravity', model: 'Gemini 4 Hydrogen (Low)' }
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
const SAID = 'Google reviews with Gemini 4 Hydrogen (Low).'

it.each(['/review', '/translate', '/fetch', '/fetch?get=untranslated'])('%s says the model before the start, with a way to change it', async (path) => {
  await open(path)
  await waitFor(() => expect(text()).toContain(SAID))
  expect(within(main()).getByRole('link', { name: 'Change the model' }).getAttribute('href')).toBe('/settings?tab=ai')
})

it.each(['/review', '/fetch'])('%s says none while no AI is asked', async (path) => {
  await open(path)
  await waitFor(() => expect(text()).toContain(SAID))
  fireEvent.click(await screen.findByRole('checkbox', { name: /rules/i }))
  await waitFor(() => expect(text()).not.toContain(SAID))
})

it('says that the AI chooses by itself when nobody knows which it takes', async () => {
  const { model: _none, ...info } = server.info
  server.info = { ...info, reviewer: 'claude' }
  await open('/review')
  await waitFor(() => expect(text()).toContain('Claude reviews with its own default model.'))
})

it('says in a sentence that the default is slow, where the server says so', async () => {
  const { model: _none, ...info } = server.info
  server.info = { ...info, isSlow: true }
  await open('/review')
  await waitFor(() => expect(text()).toContain('Google reviews with its own default model. That one is slow, and a batch can take many minutes. Change the model'))
})

it.each(['local', 'none'] as const)('says nothing of a model for the reviewer %s', async (reviewer) => {
  server.info = { ...server.info, reviewer }
  await open('/review')
  await waitFor(() => expect(text()).toContain('Start the review'))
  expect(text()).not.toContain('reviews with')
})
