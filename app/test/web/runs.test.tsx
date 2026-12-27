// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { JobInfo, RunRequest } from '../../src/serve/api-types.js'
import { Router } from '../../web/app/router.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { RunFiles, RunTag, useStartRun } from '../../web/runs/index.js'
import { ToastProvider } from '../../web/ui/index.js'
import { fakeRuns, fileInfo, type FakeRuns } from './fake-runs.js'

// What every screen with a run takes from web/runs. The review's tests have
// the rest of it, seen from the whole page.

let server: FakeRuns

beforeEach(async () => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  history.replaceState(null, '', '/translate')
  server = fakeRuns()
  await session.start()
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.unstubAllGlobals()
})

const job = (patch: Partial<JobInfo> = {}): JobInfo => ({ id: 'a', kind: 'translate', title: 'a.po', state: 'done', startedAt: 1, endedAt: 1000, pid: 4, runIds: [], ...patch })

it('a run opens under the section of its kind once it has started', async () => {
  function Start() {
    const { start } = useStartRun()
    // Its request comes with the Translate screen.
    return <button onClick={() => void start({ kind: 'translate', fileId: 'f1' } as unknown as RunRequest)}>Start</button>
  }
  render(<Router><Start /></Router>)
  fireEvent.click(screen.getByRole('button'))
  await waitFor(() => expect(location.pathname).toBe('/translate/started-1'))
})

it('every file of a run is there to take, and only the one that changed says so', async () => {
  server.put(job())
  server.results.set('a', [{ ...fileInfo('one.po'), modifiedAt: 900 }, { ...fileInfo('two.po'), modifiedAt: 5000 }])
  render(<ToastProvider><RunFiles job={job()} /></ToastProvider>)
  await waitFor(() => expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(2))
  expect(document.body.textContent!.match(/changed after this run ended/g)).toHaveLength(1)
  expect(document.body.textContent).toMatch(/one\.po.*two\.po.*changed after/)
  await act(async () => {})
})

it('a run has the word for its state, and one of a terminal says that', () => {
  const { container } = render(<><RunTag run={job({ state: 'lost' })} /><RunTag run={{ elsewhere: true, runId: 1, kind: 'review', title: 'x', startedAt: 1 }} /></>)
  expect([...container.querySelectorAll('.ui-tag')].map((t) => t.textContent)).toEqual(['Broke off', 'In a terminal'])
})
