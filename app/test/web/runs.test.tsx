// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobEvent, JobInfo } from '../../src/serve/api-types.js'
import { Router } from '../../web/app/router.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { inWindow, intentOf, messagesOf, refusalOf, RunControls, RunFiles, RunLink, runRow, RunTag, useStartRun } from '../../web/runs/index.js'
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
  vi.restoreAllMocks()
})

const job = (patch: Partial<JobInfo> = {}): JobInfo => ({ id: 'a', kind: 'translate', title: 'a.po', state: 'done', startedAt: 1, endedAt: 1000, pid: 4, runIds: [], ...patch })

it('a run opens under the section of its kind once it has started', async () => {
  function Start() {
    const { start } = useStartRun()
    return <button onClick={() => void start({ kind: 'translate', fileId: 'f1', mode: 'pending' })}>Start</button>
  }
  server.on('POST /api/runs', ({ sent }) => ({ ...job(), id: 'started-1', kind: (sent as { kind: string }).kind }))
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

// Each button waits for its own answer: the one that is pressed second must not
// let the first be pressed again.
it('a file is downloaded once, though its folder was asked for meanwhile', async () => {
  server.put(job())
  server.results.set('a', [fileInfo('one.po', 'r1')])
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  render(<ToastProvider><RunFiles job={job()} /></ToastProvider>)
  const button = (name: string) => screen.getByRole('button', { name })
  await waitFor(() => button('Download'))
  server.answersAfterMs = 30
  for (const name of ['Download', 'Show in folder', 'Download', 'Show in folder']) fireEvent.click(button(name))
  await act(() => new Promise((resolve) => setTimeout(resolve, 120)))
  expect(server.to('GET /api/files/r1')).toHaveLength(1)
  expect(server.to('POST /api/files/r1/reveal')).toHaveLength(1)
  // And both can be pressed again.
  fireEvent.click(button('Download'))
  await waitFor(() => expect(server.to('GET /api/files/r1')).toHaveLength(2))
  await act(() => new Promise((resolve) => setTimeout(resolve, 80)))
})

it('a run has the word for its state, and one of a terminal says that', () => {
  const { container } = render(<><RunTag run={job({ state: 'lost' })} /><RunTag run={{ elsewhere: true, runId: 1, kind: 'review', title: 'x', startedAt: 1 }} /></>)
  expect([...container.querySelectorAll('.ui-tag')].map((t) => t.textContent)).toEqual(['Broke off', 'In a terminal'])
})

it('a run is a row of a table, with the way to it, and one of a terminal without one', () => {
  const rows = [job({ id: 'a b' }), { elsewhere: true as const, runId: 1, kind: 'review', title: 'x.po', startedAt: 1 }].map(runRow)
  expect(rows.map(({ id, href }) => [id, href])).toEqual([['a b', '/translate/a%20b'], ['elsewhere-1', undefined]])
  render(<>{rows.map((row) => <RunLink key={row.id} row={row} />)}</>)
  expect(screen.getByRole('link').textContent).toBe('a.po')
  // The name is somebody else's text.
  expect(screen.getByText('x.po').getAttribute('dir')).toBe('auto')
})

describe('a run that is told something', () => {
  const said = (...events: Array<Record<string, unknown>>): JobEvent[] => events.map((event, seq) => ({ seq, event: { t: seq, ...event } as JobEvent['event'] }))
  const REFUSED = [
    { type: 'error', message: 'Claude is not signed in.', item: { index: 2 } },
    { type: 'stopping', at: 1, cause: 'refused' },
  ]
  const going = (state: JobInfo['state'] = 'running') => {
    const { endedAt: _, ...rest } = job({ state })
    return rest
  }
  const show = (state: JobInfo['state'], events: JobEvent[] = [], onControlled = () => {}) =>
    render(<ToastProvider><RunControls job={going(state)} events={events} stopTitle="Stop this translation?" onControlled={onControlled}>What is done is kept.</RunControls></ToastProvider>)
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
  const words = () => server.to('POST /api/runs/a/control').map(({ body }) => (JSON.parse(String(body)) as { word: string }).word)
  beforeEach(() => server.put(going()))

  // The page would say that the person has stopped it, who has done nothing.
  it('is not taken for stopped by the person when the agent refused', () => {
    expect(intentOf(going('stopping'), said(...REFUSED))).toBeUndefined()
    expect(intentOf(going('stopping'), said({ type: 'paused', at: 1 }, ...REFUSED))).toBeUndefined()
    expect(intentOf(going('stopping'), said({ type: 'stopping', at: 1 }, ...REFUSED))).toBe('stop')
    // The server knows of a stop before the run does.
    expect(intentOf(going('stopping'), [])).toBe('stop')
    expect(intentOf(going(), said({ type: 'paused', at: 1 }))).toBe('pause')
    expect(intentOf(going(), said({ type: 'paused', at: 1 }, { type: 'resumed', at: 2 }))).toBeUndefined()
  })

  // One project of a fetch: the others go on, and can still be paused.
  it('is told nothing by a project that gave up', () => {
    const gaveUp = { type: 'stopping', at: 1, cause: 'failed', message: '3 batches failed in a row: no.', item: { input: 'koji' } }
    expect(intentOf(going(), said(gaveUp))).toBeUndefined()
    expect(intentOf(going(), said({ type: 'paused', at: 1 }, gaveUp))).toBe('pause')
    show('running', said(gaveUp))
    expect(document.body.textContent).not.toContain('This run stops by itself')
    expect([button('Pause').disabled, button('Stop').disabled]).toEqual([false, false])
  })

  it('says why it stops by itself, and takes no pause then', () => {
    expect(refusalOf(said(...REFUSED))).toBe('Claude is not signed in.')
    // An error of one file is no end of the others.
    expect(refusalOf(said(REFUSED[0]!))).toBeUndefined()
    show('stopping', said(...REFUSED))
    expect(document.body.textContent).toContain('This run stops by itself')
    expect(document.body.textContent).toContain('Claude is not signed in.')
    expect([button('Pause').disabled, button('Stop').disabled]).toEqual([true, true])
  })

  it('is ended at once only while it stops, and only after a question that says what is lost', async () => {
    const { unmount } = show('running')
    expect(screen.queryByRole('button', { name: 'End it now' })).toBeNull()
    unmount()
    const onControlled = vi.fn()
    show('stopping', [], onControlled)
    fireEvent.click(button('End it now'))
    const dialog = screen.getByRole('alertdialog', { name: 'End it now?' })
    expect(dialog.textContent).toMatch(/batch.*lost/)
    expect(dialog.textContent).toMatch(/finished.*kept/)
    expect(words()).toEqual([])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Let it finish' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(words()).toEqual([])
    fireEvent.click(button('End it now'))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'End it now' }))
    await waitFor(() => expect(words()).toEqual(['end']))
    await waitFor(() => expect(onControlled).toHaveBeenCalled())
    // It is gone in a moment. Until then there is nothing more to say to it.
    await waitFor(() => expect(button('End it now').getAttribute('aria-disabled')).toBe('true'))
  })

  it('says beside the buttons why the server did not take the word', async () => {
    server.refuse('POST /api/runs/a/control', 500, 'It did not work.')
    show('running')
    fireEvent.click(button('Pause'))
    await waitFor(() => expect(document.querySelector('.ui-callout')?.textContent).toBe('It did not work.'))
    expect(button('Pause').getAttribute('aria-disabled')).toBeNull()
  })
})

// The words of a run are written for the command line too.
it.each([
  ["No locale rules for tr; only the universal checks run. Fetch your locale team's file with: polyglots rules fetch tr, or start one with: polyglots rules edit tr", 'No locale rules for tr; only the universal checks run.'],
  ['the server sent nothing for 180s, so the reply was abandoned (polyglots config set localIdleTimeout <seconds> if the model is only slow)', 'the server sent nothing for 180s, so the reply was abandoned'],
  ['Ollama is not reachable at http://localhost:11434. Start it with: ollama serve', 'Ollama is not reachable at http://localhost:11434.'],
  ['codex is signed out. Run codex login, then start again.', 'codex is signed out. Sign in to ChatGPT in its own app or terminal, then try again.'],
  ['antigravity is signed out. Run agy login to sign in, then start again.', 'antigravity is signed out. Sign in to Google Antigravity in its own app or terminal, then try again.'],
  ['not logged in (run: claude auth login)', 'not logged in. Sign in to Claude in its own app or terminal, then try again.'],
  ['The tools are not there. Run agy mcp list to see them.', 'The tools are not there.'],
  ['codex cannot use x: no. Choose one your plan has: polyglots config set codex.model <name>', 'codex cannot use x: no.'],
  ['antigravity no longer offers the model gemini-3.8-flash-low. Choose another model. List them with agy models, then: polyglots config set antigravity.model <id>', 'antigravity no longer offers the model gemini-3.8-flash-low. Choose another model.'],
  ['The files declare de, not one locale polyglots can use.', 'The files declare de, not one locale polyglots can use.'],
  // About a command, and none to type.
  ['codex login status exited 3', 'codex login status exited 3'],
  ['agy models are not there. Look at your account.', 'agy models are not there. Look at your account.'],
  ['The list is old. Run agy models to see it.', 'The list is old.'],
  ['The claude login page is slow.', 'The claude login page is slow.'],
  ['not logged in (run: codex login).', 'not logged in. Sign in to ChatGPT in its own app or terminal, then try again.'],
  // Better with a command in it than without a word.
  ['Set it up with: polyglots setup', 'Set it up with: polyglots setup'],
])('a message of a run is shown without its commands: %s', (said, shown) => {
  expect(inWindow(said)).toBe(shown)
  const events = [{ type: 'warning', message: said }, { type: 'error', message: said }, { type: 'stopping', cause: 'refused' }].map((event, seq) => ({ seq, event: { t: seq, ...event } })) as JobEvent[]
  expect([messagesOf(events, 'warning'), refusalOf(events)]).toEqual([[shown], shown])
})

// An agent's own words can be in it, of any length.
it.each([' ', '(', 'polyglots config ', '(polyglots config '])('a very long message is cut, and takes no time: %j', (piece) => {
  const said = `It failed.${piece.repeat(200_000 / piece.length)}`
  const from = performance.now()
  const shown = inWindow(said)
  expect(performance.now() - from).toBeLessThan(200)
  expect(shown.startsWith('It failed.')).toBe(true)
  expect(shown.length).toBeLessThanOrEqual(2001)
})
