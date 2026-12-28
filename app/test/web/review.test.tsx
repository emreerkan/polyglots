// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileCheck } from '../../src/serve/api-types.js'
import type { ReviewEvent, ReviewSummary } from '../../src/progress/events.js'
import { barDone, barTotal, reduceReviewProgress } from '../../src/progress/review.js'
import { App } from '../../web/app/App.js'
import { Router } from '../../web/app/router.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { useFileChoice, type FileChoice } from '../../web/runs/index.js'
import { fakeRuns, fileInfo, type FakeRuns } from './fake-runs.js'
import { json } from './helpers.js'

// The review screen in the whole page, against a server in memory: what it
// asks for, and what a person reads.

let server: FakeRuns

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(path = '/review') {
  history.replaceState(null, '', path)
  await session.start()
  render(<App />)
  await act(async () => {})
}
const main = () => screen.getByRole('main')
const text = () => main().textContent!.replace(/\s+/g, ' ')
const says = (words: string | RegExp) => waitFor(() => (typeof words === 'string' ? expect(text()).toContain(words) : expect(text()).toMatch(words)))
const button = (name: string) => within(main()).getByRole('button', { name })
const press = (key: string) => fireEvent.keyDown(document.body, { key, code: `Key${key.toUpperCase()}` })
const bodyOf = (route: string, i = 0) => JSON.parse(String(server.to(route)[i]!.body)) as unknown
/** The number of each tile, by what it counts. */
const tiles = () => Object.fromEntries([...document.querySelectorAll('.ui-stat')].map((t) => [t.querySelector('small')!.textContent, t.querySelector('b')!.textContent]))

function choose(file: File): void {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  fireEvent.change(input)
}
async function pick(name: string) {
  const field = await screen.findByRole('combobox', { name: 'File' })
  act(() => field.focus())
  fireEvent.change(field, { target: { value: name } })
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1))
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  fireEvent.keyDown(field, { key: 'Enter' })
  fireEvent.keyUp(field, { key: 'Enter' })
}

const T = 1_798_000_000_000
// What a review says of a string, by its outcome.
const SAID: Record<string, Record<string, unknown>> = {
  repaired: { was: 'Eski', rules: ['title-case'] },
  flagged: { reason: 'the glossary says “sepet”', rules: ['glossary', 'title-case'] },
  unreviewed: { reason: 'it could not be reviewed' },
}
const entries = (index: number, ...outcomes: string[]) => ({
  type: 'entries', index, entries: outcomes.map((outcome, i) => ({ key: `ctx\u0004${index}-${i}`, msgid: `String ${index}-${i}`, outcome, text: `Metin ${index}-${i}`, ...SAID[outcome] })),
})
const START = [
  { type: 'job', pid: 42, command: 'review' },
  { type: 'run', id: 7, file: '/f/woo-tr.po' },
  { type: 'start', file: '/f/woo-tr.po', total: 1359, reviewable: 1200, project: 'Plugins - WooCommerce', reviewer: 'claude:sonnet' },
  { type: 'rules-done', flagged: 3, suspects: 40, memoryApproved: 200, memoryRepaired: 44 },
]
/** A run in its third batch of four, two minutes for each. */
const GOING = [
  ...START,
  { type: 'cached', entries: 50, batches: 2 },
  { type: 'batch-start', index: 1, of: 4, size: 25, at: T },
  entries(1, 'approved', 'approved', 'repaired', 'flagged'),
  { type: 'batch-done', index: 1, problems: 2, at: T + 120_000 },
  { type: 'batch-start', index: 2, of: 4, size: 25, at: T + 120_000 },
  entries(2, 'approved', 'unreviewed'),
  { type: 'batch-failed', index: 2, size: 25, reason: 'Claude did not answer (run: claude auth login)', at: T + 240_000 },
  { type: 'batch-start', index: 3, of: 4, size: 25, at: T + 240_000 },
]
const SUMMARY: ReviewSummary = {
  file: '/f/woo-tr.po', locale: 'tr', total: 1359, skipped: 159, reviewed: 1200, problems: 90, needsReview: 0, approvable: 1110, unreviewed: 0,
  pending: 0, repaired: 60, written: 95, byRule: { glossary: 12, 'title-case': 70 }, byGroup: { glossary: 12 }, problemsFile: '/f/woo-tr-repaired.po',
}
const ended = (patch: Partial<ReviewSummary> = {}) => [...GOING, { type: 'done', summary: { ...SUMMARY, ...patch } }, { type: 'exit', code: 0 }]
const without = <K extends keyof ReviewSummary>(key: K) => ({ [key]: undefined }) as unknown as Partial<ReviewSummary>

describe('choosing a file', () => {
  it('takes one by dropping, choosing or picking, and an address to Fetch', async () => {
    server.files = [fileInfo('woo-tr.po')]
    await open()
    await screen.findByRole('combobox', { name: 'File' })
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe('Review')
    expect(button('Choose a file')).toBeDefined()
    expect(within(main()).queryByText(/^[px]$/)).toBeNull()
    const address = within(main()).getByRole('textbox', { name: /translate\.wordpress\.org/ })
    // Nothing is there to be fetched yet.
    fireEvent.click(button('Fetch it'))
    expect(location.pathname).toBe('/review')
    fireEvent.change(address, { target: { value: ' https://translate.wordpress.org/projects/wp-themes/koji/tr/default/ ' } })
    fireEvent.click(button('Fetch it'))
    expect(location.pathname).toBe('/fetch')
    await waitFor(() => expect(within(screen.getByRole('grid', { name: 'Chosen projects' })).getByText('wp-themes/koji')).toBeDefined())
  })

  it('sends the bytes with the name in the query, and reviews the file under the name the server gave it', async () => {
    await open()
    const file = new File(['msgid ""'], 'woo tr.po')
    choose(file)
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'File' }) as HTMLInputElement).value).toBe('woo tr.po'))
    const [sent] = server.to('POST /api/files')
    expect([sent!.path, sent!.headers.get('content-type'), sent!.body]).toEqual(['/api/files?name=woo+tr.po', 'application/octet-stream', file])
    fireEvent.click(button('Start the review'))
    await waitFor(() => expect(location.pathname).toBe('/review/started-1'))
    expect(bodyOf('POST /api/runs')).toEqual({ kind: 'review', fileId: 'id-of-woo tr.po', noAi: false, fresh: false })
    await says('Starting')
  })

  /** The file that is chosen, as a row says it. */
  const row = () => document.querySelector('.ui-file')?.textContent
  const startsNext = () => [button('Start the review').className.includes('ui-button-pulsing'), document.activeElement === button('Start the review')]

  it('shows that a file that was sent has been taken, and that the review comes next', async () => {
    await open()
    await screen.findByRole('combobox', { name: 'File' })
    expect(row()).toBeUndefined()
    act(() => button('Choose a file').focus())
    choose(new File(['x'], 'woo-tr.po'))
    await waitFor(() => expect(row()).toBe('woo-tr.po1,359 stringsReady'))
    expect(document.querySelector('.ui-file-state svg')).not.toBeNull()
    await waitFor(() => expect(startsNext()).toEqual([true, true]))
    expect(document.querySelector('.ui-hidden[aria-live]')!.textContent).toContain('woo-tr.po, 1,359 strings, Ready')
  })

  it('shows the same of one that was picked, and leaves the focus in the field', async () => {
    server.files = [fileInfo('a.po')]
    await open()
    await pick('a.po')
    await waitFor(() => expect(row()).toBe('a.po1,359 stringsReady'))
    await waitFor(() => expect(startsNext()).toEqual([true, false]))
  })

  it('does not take the focus from an address that is typed meanwhile', async () => {
    server.answersAfterMs = 20
    await open()
    const address = await within(main()).findByRole('textbox', { name: /translate\.wordpress\.org/ })
    choose(new File(['x'], 'woo-tr.po'))
    act(() => address.focus())
    await waitFor(() => expect(startsNext()).toEqual([true, false]))
    expect(document.activeElement).toBe(address)
  })

  it('shows the file of a link, and calls for nothing', async () => {
    server.files = [fileInfo('a.po', 'f1')]
    await open('/review?file=f1')
    await waitFor(() => expect(row()).toBe('a.po1,359 stringsReady'))
    expect(startsNext()).toEqual([false, false])
  })

  it('says that it checks the file, and calls for the start only when it is in order', async () => {
    let found: FileCheck = { state: 'checking' }
    server.strings = () => found
    await open()
    choose(new File(['x'], 'woo-tr.po'))
    await waitFor(() => expect(row()).toBe('woo-tr.poChecking…'))
    expect(startsNext()).toEqual([false, false])
    // Nobody is told when it is done: the page asks.
    found = { state: 'ready', strings: 1359 }
    await waitFor(() => expect(row()).toBe('woo-tr.po1,359 stringsReady'), { timeout: 3000 })
    await waitFor(() => expect(startsNext()).toEqual([true, true]))
  })

  it('does not start with a file that cannot be read, and says why it cannot', async () => {
    server.strings = (id) => (id === 'id-of-bad.po' ? { state: 'unreadable', reason: 'Error parsing PO data: <b>at line 6' } : 3)
    server.files = [fileInfo('good.po')]
    await open()
    choose(new File(['x'], 'bad.po'))
    await waitFor(() => expect(row()).toBe('bad.poThis file cannot be readError parsing PO data: <b>at line 6'))
    expect(button('Start the review').hasAttribute('data-disabled')).toBe(true)
    expect(startsNext()).toEqual([false, false])
    fireEvent.submit(button('Start the review').closest('form')!)
    await act(async () => {})
    expect(server.to('POST /api/runs')).toEqual([])
    // Only of this one.
    await pick('good.po')
    await waitFor(() => expect(row()).toBe('good.po3 stringsReady'))
    expect(button('Start the review').hasAttribute('data-disabled')).toBe(false)
  })

  it('says of one that could not be checked only that, and lets the run find out', async () => {
    server.strings = () => ({ state: 'unchecked' })
    server.files = [fileInfo('a.po')]
    await open()
    await pick('a.po')
    await waitFor(() => expect(row()).toBe('a.poCould not be checked'))
    expect(startsNext()).toEqual([false, false])
    fireEvent.click(button('Start the review'))
    await waitFor(() => expect(location.pathname).toBe('/review/started-1'))
  })

  // The form lets no press through a button that is off. This is for a screen
  // that starts without one.
  it('gives no file to start with when it cannot be read', async () => {
    server.strings = () => ({ state: 'unreadable', reason: 'No.' })
    server.files = [fileInfo('a.po', 'f1')]
    history.replaceState(null, '', '/review?file=f1')
    await session.start()
    let choice!: FileChoice
    const Probe = () => ((choice = useFileChoice()), null)
    render(<Router><Probe /></Router>)
    await waitFor(() => expect(choice.check.data).toMatchObject({ state: 'unreadable' }))
    expect(choice.file).toBeDefined()
    let taken: unknown = 'nothing yet'
    act(() => void (taken = choice.take()))
    expect(taken).toBeUndefined()
  })

  it('says that a run works on it, and does not call for a second', async () => {
    server.strings = () => ({ state: 'held' })
    server.files = [fileInfo('a.po')]
    await open()
    await pick('a.po')
    await waitFor(() => expect(row()).toBe('a.poA run works on it'))
    expect(startsNext()).toEqual([false, false])
  })

  it('looks at the file again when the person comes back, who may have mended it elsewhere', async () => {
    server.files = [fileInfo('a.po', 'f1')]
    server.strings = () => ({ state: 'unreadable', reason: 'No.' })
    await open('/review?file=f1')
    await waitFor(() => expect(row()).toContain('cannot be read'))
    server.strings = () => 5
    act(() => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(row()).toBe('a.po5 stringsReady'))
  })

  it('counts anew when a run has ended, which can have written into the file', async () => {
    server.files = [fileInfo('a.po', 'f1')]
    await open('/review?file=f1')
    await waitFor(() => expect(row()).toContain('1,359 strings'))
    server.strings = () => 7
    await act(async () => server.tell('jobs'))
    await waitFor(() => expect(row()).toContain('7 strings'))
  })

  it('says of a file with nothing in it', async () => {
    server.strings = () => 0
    await open()
    choose(new File(['x'], 'photo.po'))
    await waitFor(() => expect(row()).toBe('photo.poNo strings in it'))
    expect(startsNext()).toEqual([false, false])
  })

  it('says why a file cannot be read', async () => {
    server.strings = () => json({ message: 'The file is no longer there.' }, 404)
    await open()
    choose(new File(['x'], 'a.po'))
    await says('The file is no longer there.')
    expect(row()).toBeUndefined()
  })

  it('starts with the choices that were made', async () => {
    server.files = [fileInfo('a.po'), fileInfo('b.po')]
    await open()
    await pick('b.po')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Rules only' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'From the start' }))
    fireEvent.click(button('Start the review'))
    await waitFor(() => expect(server.to('POST /api/runs')).toHaveLength(1))
    expect(bodyOf('POST /api/runs')).toEqual({ kind: 'review', fileId: 'id-of-b.po', noAi: true, fresh: true })
  })

  it('has the file chosen that the address names', async () => {
    server.files = [fileInfo('a.po'), fileInfo('b c.po', 'f2')]
    await open('/review?file=f2')
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'File' }) as HTMLInputElement).value).toBe('b c.po'))
    expect(text()).not.toContain('not in your folder any more')
  })

  it('says that the file the address names is gone, until another is chosen', async () => {
    server.files = [fileInfo('a.po')]
    await open('/review?file=f2')
    await says('The file of this link is not in your folder any more')
    await pick('a.po')
    await waitFor(() => expect(text()).not.toContain('not in your folder any more'))
  })

  it('does not offer a file it sent once the folder no longer has it', async () => {
    await open()
    choose(new File(['x'], 'mine.po'))
    const field = () => screen.getByRole('combobox', { name: 'File' }) as HTMLInputElement
    await waitFor(() => expect(field().value).toBe('mine.po'))
    // The list that was asked for after the sending has been here.
    await waitFor(() => expect(server.to('GET /api/files').length).toBeGreaterThan(1))
    await act(async () => {})
    server.files = []
    server.put({ id: 'a', state: 'done', endedAt: 1 })
    await act(async () => server.tell('jobs'))
    await waitFor(() => expect(field().value).toBe(''))
  })

  // To review what a review wrote would review the review.
  it('does not offer what a review wrote, and says so of a link to one', async () => {
    server.files = [fileInfo('a.po', 'f1'), { ...fileInfo('a-repaired.po', 'f2'), isReviewOutput: true }]
    await open('/review?file=f2')
    await says('was written by a review')
    fireEvent.click(document.querySelector('.ui-combo button')!)
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringMatching(/^a\.po/)]))
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    fireEvent.click(button('Start the review'))
    await act(async () => {})
    expect(server.to('POST /api/runs')).toEqual([])
  })

  it('starts one review however fast the button is pressed', async () => {
    server.files = [fileInfo('a.po', 'f1')]
    server.answersAfterMs = 20
    await open('/review?file=f1')
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'File' }) as HTMLInputElement).value).toBe('a.po'))
    act(() => {
      button('Start the review').click()
      button('Start the review').click()
    })
    fireEvent.click(button('Start the review'))
    await waitFor(() => expect(location.pathname).toBe('/review/started-1'))
    expect(server.to('POST /api/runs')).toHaveLength(1)
  })

  it('leaves a person where they went while it started', async () => {
    server.files = [fileInfo('a.po', 'f1')]
    server.answersAfterMs = 30
    await open('/review?file=f1')
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'File' }) as HTMLInputElement).value).toBe('a.po'))
    fireEvent.click(button('Start the review'))
    press('h')
    expect(location.pathname).toBe('/')
    await waitFor(() => expect(server.to('POST /api/runs')).toHaveLength(1))
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
    expect(location.pathname).toBe('/')
  })

  it('asks for a file when there is none yet', async () => {
    server.files = [fileInfo('a.po')]
    await open()
    await screen.findByRole('combobox', { name: 'File' })
    fireEvent.click(button('Start the review'))
    await says('Choose a file first.')
    expect(server.to('POST /api/runs')).toEqual([])
  })

  it('reviews by the rules alone when no reviewer is set up, and says why', async () => {
    server.info = { ...server.info, reviewer: 'none' }
    server.files = [fileInfo('a.po')]
    await open()
    const only = (await screen.findByRole('checkbox', { name: 'Rules only' })) as HTMLInputElement
    await waitFor(() => expect([only.checked, only.disabled]).toEqual([true, true]))
    expect(text()).toContain('No review AI is set up')
    await pick('a.po')
    fireEvent.click(button('Start the review'))
    await waitFor(() => expect(server.to('POST /api/runs')).toHaveLength(1))
    expect(bodyOf('POST /api/runs')).toMatchObject({ noAi: true })
  })

  it('says what is wrong with the settings, and that there is no locale', async () => {
    const { locale: _, ...info } = server.info
    server.info = { ...info, problem: 'The folder for your files cannot be used.' }
    await open()
    await says('The folder for your files cannot be used.')
    expect(text()).toContain('No locale yet')
  })

  it.each([
    [400, 'The file has a name that cannot be used. Rename it and add it again.'],
    [413, 'The file is larger than 50 MiB.'],
  ])('says why the server does not take a file (%i)', async (status, message) => {
    server.refuse('POST /api/files', status, message)
    await open()
    choose(new File(['x'], 'a[1].po'))
    await says(message)
    // It can be tried again.
    server.allow('POST /api/files')
    choose(new File(['x'], 'a.po'))
    await waitFor(() => expect(text()).not.toContain(message))
  })

  it.each([
    [409, 'A run already works on a.po. Wait for it to end, or stop it.'],
    [400, 'The name of a[1].po has one of * ? [ ] { } in it. Rename the file and choose it again.'],
    [403, 'The file is not in the folder for your files.'],
    [503, 'polyglots is stopping, so no run can start. Open it again first.'],
  ])('says why a review does not start (%i)', async (status, message) => {
    server.files = [fileInfo('a.po')]
    server.refuse('POST /api/runs', status, message)
    await open()
    await pick('a.po')
    fireEvent.click(button('Start the review'))
    await says(message)
    expect(location.pathname).toBe('/review')
    // What is in the folder now may be something else.
    await waitFor(() => expect(server.to('GET /api/files').length).toBeGreaterThan(1))
  })

  it('refuses a file over 50 MB before it is sent', async () => {
    await open()
    const file = new File(['x'], 'a.po')
    Object.defineProperty(file, 'size', { value: 50 * 1024 * 1024 + 1 })
    choose(file)
    await says('The file is larger than 50 MB.')
    expect(server.to('POST /api/files')).toEqual([])
  })
})

describe('the reviews of before', () => {
  it('lead to each, those that go on first, and other runs are named with no link', async () => {
    server.put({ id: 'old', title: 'going.po', state: 'paused', startedAt: 1 })
    for (let i = 0; i < 12; i++) server.put({ id: `d${i}`, title: `done-${i}.po`, state: 'done', startedAt: 100 + i, endedAt: 200 + i })
    server.put({ id: 't', kind: 'translate', title: 'translated.po', startedAt: 500 })
    server.elsewhere = [{ elsewhere: true, runId: 9, kind: 'review', title: 'terminal.po', startedAt: 900 }]
    await open()
    const table = await screen.findByRole('grid', { name: 'Recent reviews' })
    const links = within(table).getAllByRole('link')
    expect(links.slice(0, 2).map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['going.po', '/review/old'], ['done-11.po', '/review/d11']])
    expect(within(table).getAllByRole('row')).toHaveLength(11)
    expect(within(table).queryByText('translated.po')).toBeNull()
    expect(within(table).getByText('terminal.po').closest('a')).toBeNull()
    expect(within(table).getByText('Paused')).toBeDefined()
    expect(text()).toContain('outside this window')
    fireEvent.click(links[0]!)
    expect(location.pathname).toBe('/review/old')
  })

  it('are none at first, and nothing is said of other windows', async () => {
    await open()
    await says('No review yet.')
    expect(text()).not.toContain('outside this window')
  })
})

describe('a review that goes on', () => {
  const expected = () => {
    const state = reduceReviewProgress(GOING as unknown as ReviewEvent[])
    return {
      state,
      tiles: {
        approved: String(state.outcomes.approved),
        repaired: String(state.outcomes.repaired),
        'need you': String(state.outcomes.flagged + state.outcomes.unreviewed),
        'settled from memory': String(state.memoryApproved + state.memoryRepaired),
      },
    }
  }

  it('shows the numbers of the reducer that the terminal app has', async () => {
    server.put({ id: 'a' }, GOING)
    await open('/review/a')
    const { state, tiles: numbers } = expected()
    await waitFor(() => expect(tiles()).toEqual(numbers))
    expect(numbers).toEqual({ approved: '3', repaired: '1', 'need you': '2', 'settled from memory': '244' })
    const bar = within(main()).getByRole('progressbar')
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual([String(barDone(state)), String(barTotal(state))])
    expect(text()).toContain('Batch 5 of 6')
    // Two batches of two minutes each are left.
    expect(text()).toContain('about 4 minutes left')
    expect(text()).toContain('50 strings were judged in an earlier review')
    // 6 from the batches, 244 from the memory, 50 from before.
    expect(text()).toContain('300 of 1,200')
    expect(text()).toContain('Batch 4 failed (25 strings): Claude did not answer. Sign in to Claude')
  })

  /** The first batch of nine, a hundred seconds in it, and twenty before it. */
  const FIRST = [...START, { type: 'batch-start', index: 1, of: 9, size: 25, at: T + 20_000 }]
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  /** Opened a little before, so that the last tick falls into the second that begins then. */
  async function openAt(now: number) {
    vi.useFakeTimers({ now: now + 999 - 2500 })
    await open('/review/a')
    await pass(2500)
  }

  it('shows in its first batch that it works: the bar has begun, two times go on, and no time left is guessed', async () => {
    server.put({ id: 'a', startedAt: T }, FIRST)
    await openAt(T + 120_000)
    expect(text()).toContain('Batch 1 of 9 · 1:40')
    expect(text()).toContain('Running for 2:00')
    expect(text()).toContain('Estimating after the first batch')
    expect(text()).not.toContain('left')
    const bar = within(main()).getByRole('progressbar')
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuetext')]).toEqual(['0', 'Batch 1 of 9, Estimating after the first batch'])
    expect(document.querySelector('.ui-progress-working')).not.toBeNull()
    await pass(3000)
    expect(text()).toContain('Batch 1 of 9 · 1:43')
    expect(text()).toContain('Running for 2:03')
  })

  it('has the time that is left once a batch has ended, and the time of the next one', async () => {
    server.put({ id: 'a', startedAt: T }, [...FIRST, { type: 'batch-done', index: 1, problems: 0, at: T + 140_000 }, { type: 'batch-start', index: 2, of: 9, size: 25, at: T + 140_000 }])
    await openAt(T + 150_000)
    expect(text()).toContain('Batch 2 of 9 · 0:10')
    expect(text()).toContain('about 16 minutes left')
    expect(text()).not.toContain('Estimating')
  })

  it('says how often the agent has looked something up in the batch in progress, and announces none of it', async () => {
    server.put({ id: 'a', startedAt: T }, FIRST)
    await openAt(T + 120_000)
    // Its place is there from the start, so that nothing moves when it comes.
    const lines = () => main().querySelectorAll('.ui-panel p').length
    const before = lines()
    expect(text()).toContain('0 lookups in the memory and glossary')
    await act(async () => server.emit('a', { type: 'activity', index: 1, lookups: 1, at: T + 121_000 }))
    expect(text()).toContain('1 lookup in the memory and glossary')
    await act(async () => server.emit('a', { type: 'activity', index: 1, lookups: 1200, at: T + 123_000 }))
    expect(text()).toContain('1,200 lookups in the memory and glossary')
    expect(lines()).toBe(before)
    expect(screen.getByText(/lookups in the memory/).closest('[aria-live], [role="status"], [role="log"]')).toBeNull()
    await act(async () => server.emit('a', { type: 'batch-done', index: 1, problems: 0, at: T + 124_000 }))
    expect(text()).not.toContain('lookups')
  })

  it('promises no estimate for a review of one batch', async () => {
    server.put({ id: 'a', startedAt: T }, [...START, { type: 'batch-start', index: 1, of: 1, size: 25, at: T }])
    await openAt(T + 10_000)
    expect(text()).toContain('Batch 1 of 1 · 0:10')
    expect(text()).not.toMatch(/Estimating|left/)
  })

  it('stands still while it is paused, also after a reload', async () => {
    const parked = [...FIRST, { type: 'paused', at: T + 30_000 }, { type: 'batch-done', index: 1, problems: 0, at: T + 80_000 }]
    server.put({ id: 'a', startedAt: T, state: 'paused' }, parked)
    await openAt(T + 500_000)
    expect(text()).toContain('Paused after batch 1 of 9')
    expect(text()).toContain('Paused after 1:20 of work')
    expect(document.querySelector('.ui-progress-working')).toBeNull()
    await pass(5000)
    expect(text()).toContain('Paused after 1:20 of work')
    await act(async () => server.emit('a', { type: 'resumed', at: T + 506_000 }))
    await act(async () => server.emit('a', { type: 'batch-start', index: 2, of: 9, size: 25, at: T + 506_000 }))
    vi.setSystemTime(T + 515_999)
    await pass(1000)
    expect(text()).toContain('Running for 1:30, without the pauses')
    expect(text()).toContain('Batch 2 of 9 · 0:10')
  })

  it('shows the same after a reload in the middle, and when it was watched from the start', async () => {
    // Its times go on, and the reload takes one.
    vi.spyOn(Date, 'now').mockReturnValue(T + 300_000)
    server.put({ id: 'a' })
    await open('/review/a')
    await says('Starting')
    await waitFor(() => expect(server.streams()).toBe(1))
    for (const event of GOING) await act(async () => server.emit('a', event))
    await waitFor(() => expect(tiles()).toEqual(expected().tiles))
    const watched = text()
    cleanup()
    session.end()
    await open('/review/a')
    await waitFor(() => expect(tiles()).toEqual(expected().tiles))
    expect(text()).toBe(watched)
  })

  it('lists the latest strings, the newest first, each with what became of it', async () => {
    server.put({ id: 'a' }, GOING)
    await open('/review/a')
    await says('Latest strings')
    const rows = [...document.querySelectorAll('.ui-entry')].map((li) => li.textContent)
    expect(rows).toEqual([
      'String 2-1Metin 2-1 · it could not be reviewedNot reviewed', 'String 2-0Metin 2-0Approved', 'String 1-3Metin 1-3 · the glossary says “sepet”Needs you',
      'String 1-2Metin 1-2 · was “Eski”Repaired', 'String 1-1Metin 1-1Approved', 'String 1-0Metin 1-0Approved',
    ])
    for (const words of ['String 2-1', 'Metin 2-1', 'Eski']) expect(screen.getByText(words).getAttribute('dir')).toBe('auto')
  })

  it('names the rules of a string from an earlier version, which gave no reason', async () => {
    server.put({ id: 'a' }, [...START, { type: 'entries', index: 1, entries: [{ key: 'k', msgid: 'Cart', outcome: 'flagged', rules: ['glossary', 'title-case'] }] }])
    await open('/review/a')
    await says('CartGlossary term not used, Title caseNeeds you')
  })

  it('has the project as its title, and under it the file, its strings and the reviewer', async () => {
    server.put({ id: 'a' }, START)
    await open('/review/a')
    await waitFor(() => expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe('Plugins - WooCommerce'))
    expect(text()).toContain('woo-tr.po · 1,359 strings · Claude, sonnet')
  })

  // Two windows with a run each are told apart by it.
  it('has its project, or its file, in the title of the window until it is left', async () => {
    server.put({ id: 'a' }, START)
    server.put({ id: 'b', title: 'other.po' }, [{ type: 'start', file: '/f/other.po', total: 1, reviewable: 1 }])
    await open('/review/a')
    await waitFor(() => expect(document.title).toBe('Plugins - WooCommerce · Review · polyglots'))
    act(() => {
      history.pushState(null, '', '/review/b')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await waitFor(() => expect(document.title).toBe('other.po · Review · polyglots'))
    press('h')
    expect(document.title).toBe('Home · polyglots')
  })

  // A screen reader would read Turkish as if it were English.
  it('gives the strings the language of the file', async () => {
    const start = { ...START[2], locale: 'pt-br' }
    server.put({ id: 'a' }, [start, entries(1, 'repaired')])
    await open('/review/a')
    await says('Metin 1-0')
    expect(['String 1-0', 'Metin 1-0', 'Eski'].map((words) => screen.getByText(words).getAttribute('lang'))).toEqual(['en', 'pt-BR', 'pt-BR'])
  })

  it('has the file as its title when that names no project', async () => {
    server.put({ id: 'a' }, [{ type: 'start', file: '/f/woo-tr.po', total: 1, reviewable: 1 }])
    await open('/review/a')
    await says('1 string')
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe('woo-tr.po')
    expect(text().match(/woo-tr\.po/g)).toHaveLength(1)
  })

  // Its first batch is still to come: a full bar would say that all is done.
  it('that goes on from an earlier one shows no full bar before its first batch', async () => {
    server.put({ id: 'a' }, [...START, { type: 'cached', entries: 50, batches: 2 }])
    await open('/review/a')
    await says('Starting where the last review stopped')
    expect(text()).not.toContain('2 of 2')
    expect(within(main()).getByRole('progressbar').getAttribute('aria-valuenow')).toBeNull()
  })

  it('is not listened to any more once the page is left', async () => {
    server.put({ id: 'a' }, GOING)
    await open('/review/a')
    await says('Batch 5 of 6')
    // Not home, which follows the runs that go on.
    press('r')
    await screen.findByRole('heading', { level: 1, name: 'Review' })
    const asked = server.to('GET /api/runs/a').length
    // The next stream has whoever still listens ask for what is missing.
    server.dropStreams()
    await waitFor(() => expect(server.streams()).toBe(1), { timeout: 4000 })
    await act(async () => {})
    expect(server.to('GET /api/runs/a')).toHaveLength(asked)
  })

  it('leaves nothing of itself to the next one', async () => {
    server.put({ id: 'a' }, GOING)
    server.put({ id: 'b', title: 'other.po' }, [{ type: 'start', file: '/f/other.po', total: 5, reviewable: 5 }])
    server.answersAfterMs = 20
    await open('/review/a')
    await says('Batch 5 of 6')
    press('x')
    expect(screen.getByRole('alertdialog')).toBeDefined()
    act(() => {
      history.pushState(null, '', '/review/b')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(text()).not.toContain('Batch 5 of 6')
    await says('other.po')
    expect(tiles()).toMatchObject({ approved: '0', repaired: '0' })
  })

  it('says what the rules do before the first batch', async () => {
    server.put({ id: 'a' }, START.slice(0, 3))
    await open('/review/a')
    await says('Checking the rules')
  })

  it('says when the memory is not trusted, and what the run warned of', async () => {
    server.put({ id: 'a' }, [
      ...START.slice(0, 3), { type: 'warning', message: 'Debug mode is on.' }, { type: 'marker-ignored', file: '/f/x.po' },
      { type: 'rules-done', flagged: 0, suspects: 0, memoryApproved: 0, memoryRepaired: 0, memoryNotTrusted: true },
    ])
    await open('/review/a')
    await says('Debug mode is on.')
    expect(text()).toContain('Your locale rules say not to trust the memory')
    expect(text()).toContain('earlier version')
  })

  it('pauses and goes on, by button and by key', async () => {
    server.put({ id: 'a' }, GOING)
    await open('/review/a')
    await says('Batch 5 of 6')
    await waitFor(() => expect(server.streams()).toBe(1))
    fireEvent.click(button('Pause'))
    await waitFor(() => expect(server.to('POST /api/runs/a/control')).toHaveLength(1))
    expect(bodyOf('POST /api/runs/a/control')).toEqual({ word: 'pause' })
    // Until the run has heard it, once more would do nothing.
    press('p')
    await act(async () => {})
    expect(server.to('POST /api/runs/a/control')).toHaveLength(1)
    await act(async () => server.emit('a', { type: 'paused', at: T }))
    await says('pauses after this batch')
    await act(async () => server.emit('a', { type: 'batch-done', index: 3, problems: 0, at: T + 300_000 }))
    await says('Paused after batch 5 of 6')
    press('p')
    await waitFor(() => expect(server.to('POST /api/runs/a/control')).toHaveLength(2))
    expect(bodyOf('POST /api/runs/a/control', 1)).toEqual({ word: 'resume' })
    await act(async () => server.emit('a', { type: 'resumed', at: T + 301_000 }))
    await waitFor(() => expect(button('Pause')).toBeDefined())
  })

  it('can be paused again when the server did not take the word', async () => {
    server.put({ id: 'a' }, GOING)
    server.refuse('POST /api/runs/a/control', 500, 'It did not work.')
    await open('/review/a')
    await says('Batch 5 of 6')
    fireEvent.click(button('Pause'))
    await waitFor(() => expect(document.body.textContent).toContain('It did not work.'))
    server.allow('POST /api/runs/a/control')
    fireEvent.click(button('Pause'))
    await waitFor(() => expect(server.to('POST /api/runs/a/control')).toHaveLength(2))
  })

  it('stops only after the question', async () => {
    server.put({ id: 'a' }, GOING)
    await open('/review/a')
    await says('Batch 5 of 6')
    press('x')
    let dialog = screen.getByRole('alertdialog', { name: 'Stop this review?' })
    expect(dialog.textContent).toContain('kept')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go on' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(server.to('POST /api/runs/a/control')).toEqual([])
    fireEvent.click(button('Stop'))
    dialog = screen.getByRole('alertdialog', { name: 'Stop this review?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop it' }))
    await waitFor(() => expect(server.to('POST /api/runs/a/control')).toHaveLength(1))
    expect(bodyOf('POST /api/runs/a/control')).toEqual({ word: 'stop' })
    await says('stops after this batch')
    await waitFor(() => expect((button('Stop') as HTMLButtonElement).disabled).toBe(true))
    expect((button('Pause') as HTMLButtonElement).disabled).toBe(true)
  })

  it('has its two keys in the list of keys', async () => {
    server.put({ id: 'a' }, GOING)
    await open('/review/a')
    await says('Batch 5 of 6')
    fireEvent.click(screen.getByRole('button', { name: 'All keys' }))
    const keys = screen.getByRole('dialog', { name: 'Keys' }).textContent!
    expect(keys).toContain('Pause')
    expect(keys).toContain('Stop')
  })

  it('becomes the result when it ends', async () => {
    server.put({ id: 'a' }, GOING)
    await open('/review/a')
    await waitFor(() => expect(server.streams()).toBe(1))
    server.results.set('a', [fileInfo('woo-tr-repaired.po', 'r1')])
    await act(async () => {
      server.emit('a', { type: 'done', summary: SUMMARY })
      server.emit('a', { type: 'exit', code: 0 })
      server.change('a', { state: 'done', endedAt: T })
    })
    await says('The review is finished')
    await says('woo-tr-repaired.po')
    expect(within(main()).queryByRole('button', { name: 'Pause' })).toBeNull()
    expect(within(main()).queryByRole('progressbar')).toBeNull()
  })
})

describe('a review that is over', () => {
  const put = (state: 'done' | 'stopped' | 'failed' | 'lost', events: Array<Record<string, unknown>>, files = [{ id: 'f1', name: 'woo-tr.po' }]) =>
    server.put({ id: 'a', state, endedAt: T, files }, events)
  // The last thing a review does with its file is before its end.
  const repaired = (modifiedAt = T - 5) => server.results.set('a', [{ ...fileInfo('woo-tr-repaired.po', 'r1'), modifiedAt }])

  it('has the counts, what was found, and the file', async () => {
    put('done', ended({ needsReview: 4, skippedRules: ['no "the"'] }))
    repaired()
    await open('/review/a')
    await says('woo-tr-repaired.po')
    expect(tiles()).toEqual({ 'can be approved': '1,110', repaired: '60', 'need you': '35', 'not translated yet': '159' })
    expect(text()).toContain('Title case 70 · Glossary term not used 12')
    expect(text()).toContain('4 of them are guesses of the rules')
    expect(text()).toContain('no "the"')
    expect(within(main()).getByRole('link', { name: 'Review another file' }).getAttribute('href')).toBe('/review')
  })

  it('downloads the file with the token in the header, and never in an address', async () => {
    put('done', ended())
    repaired()
    let blob: Blob | undefined
    const clicked: Array<[string, string]> = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((given) => ((blob = given as Blob), 'blob:x'))
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push([this.download, this.href])
    })
    await open('/review/a')
    await says('woo-tr-repaired.po')
    fireEvent.click(button('Download'))
    await waitFor(() => expect(clicked).toEqual([['woo-tr-repaired.po', 'blob:x']]))
    expect(await blob!.text()).toBe('bytes of r1')
    expect(server.to('GET /api/files/r1')[0]!.headers.get('x-polyglots-session')).toBe('T1')
    expect(server.asked.filter(({ path }) => path.includes('T1'))).toEqual([])
  })

  it('says why a file does not download', async () => {
    put('done', ended())
    repaired()
    server.refuse('GET /api/files/r1', 403, 'The file is not in the folder for your files.')
    await open('/review/a')
    await says('woo-tr-repaired.po')
    fireEvent.click(button('Download'))
    await waitFor(() => expect(document.body.textContent).toContain('The file is not in the folder for your files.'))
  })

  it('shows the file in its folder, and says so when there is no desktop for it', async () => {
    put('done', ended())
    repaired()
    server.opensFolder = false
    await open('/review/a')
    await says('woo-tr-repaired.po')
    fireEvent.click(button('Show in folder'))
    await waitFor(() => expect(document.body.textContent).toContain('could not be opened'))
    expect(server.to('POST /api/files/r1/reveal')).toHaveLength(1)
  })

  // Every review of a file writes to the same place, so the one after this one
  // has put its own work there, half done perhaps.
  it.each([
    ['says that the file was changed since, and when', 60_000, true],
    ['says nothing of the kind of its own file', -5, false],
    // The disk keeps parts of a millisecond, and the events do not.
    ['takes a file from the last moment for its own', 0.7, false],
  ])('%s', async (_, after, isChanged) => {
    put('done', ended())
    repaired(T + after)
    await open('/review/a')
    await says('woo-tr-repaired.po')
    const words = /changed after this run ended, on \w{3} \d+, 20\d\d/
    if (isChanged) expect(text()).toMatch(words)
    else expect(text()).not.toContain('changed after this run ended')
  })

  it('looks again at the file when it is taken, since a later review may have begun', async () => {
    put('done', ended())
    repaired()
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await open('/review/a')
    await says('woo-tr-repaired.po')
    repaired(T + 60_000)
    fireEvent.click(button('Download'))
    await says('changed after this run ended')
  })

  it('opens the folder once for a double click', async () => {
    put('done', ended())
    repaired()
    server.answersAfterMs = 20
    await open('/review/a')
    await says('woo-tr-repaired.po')
    fireEvent.click(button('Show in folder'))
    fireEvent.click(button('Show in folder'))
    await act(() => new Promise((resolve) => setTimeout(resolve, 80)))
    expect(server.to('POST /api/files/r1/reveal')).toHaveLength(1)
    fireEvent.click(button('Show in folder'))
    await waitFor(() => expect(server.to('POST /api/files/r1/reveal')).toHaveLength(2))
  })

  it('says what was found by names, and one that has none by its id', async () => {
    put('done', ended({ byRule: { 'ai:meaning': 5, placeholder: 2, 'from-later': 1 } }))
    await open('/review/a')
    await says('What was found: Meaning (AI) 5 · Placeholder missing or added 2 · from-later 1')
  })

  it.each([['codex:gpt-6 (high)', 'ChatGPT, gpt-6 (high)'], ['antigravity', 'Google'], ['ollama:qwen3:8b', 'ollama:qwen3:8b'], ['rules only', 'rules only']])('names the reviewer %s as the settings do', async (reviewer, name) => {
    put('done', ended().map((e) => (e.type === 'start' ? { ...e, reviewer } : e)))
    await open('/review/a')
    await waitFor(() => expect(main().querySelector('.ui-page-detail')?.textContent).toBe(`woo-tr.po · 1,359 strings · ${name}`))
  })

  it('says that all can be approved when nothing was found', async () => {
    put('done', ended({ ...without('problemsFile'), problems: 0, repaired: 0, written: 0, byRule: {} }))
    await open('/review/a')
    await says('Nothing was flagged')
    expect(within(main()).queryByRole('button', { name: 'Download' })).toBeNull()
  })

  it('says that the file is gone when it is', async () => {
    put('done', ended())
    await open('/review/a')
    await says('is not in your folder any more')
  })

  it('that was stopped has what was done, and goes on where it stopped', async () => {
    // Of the same name, and not the file that was reviewed.
    server.files = [fileInfo('woo-tr.po', 'another'), fileInfo('woo-tr.po', 'f1')]
    put('stopped', [...ended({ pending: 700 }).slice(0, -2), { type: 'stopping', at: T }, ...ended({ pending: 700 }).slice(-2)])
    await open('/review/a')
    await says('700 strings are not reviewed')
    expect(text()).toContain('The review was stopped')
    expect(tiles()).toMatchObject({ repaired: '60' })
    fireEvent.click(button('Review it again'))
    await waitFor(() => expect(location.pathname).toBe('/review/started-2'))
    expect(bodyOf('POST /api/runs')).toEqual({ kind: 'review', fileId: 'f1', noAi: false, fresh: false })
  })

  // The stop came while the last batch ran, so there is nothing to go on with.
  it('that was stopped with nothing left to do is finished', async () => {
    put('done', [...GOING, { type: 'stopping', at: T }, { type: 'done', summary: SUMMARY }, { type: 'exit', code: 0 }])
    await open('/review/a')
    await says('The review is finished')
    expect(text()).not.toContain('was stopped')
    expect(within(main()).queryByRole('button', { name: 'Review it again' })).toBeNull()
  })

  it('that could not review some strings offers to try them again', async () => {
    put('done', ended({ unreviewed: 25 }))
    await open('/review/a')
    await says('25 strings could not be reviewed')
    expect(button('Review it again')).toBeDefined()
  })

  it('that gave up by itself says so', async () => {
    put('failed', ended({ pending: 700, failed: '3 batches failed in a row: You are out of quota. Run codex login.' }))
    await open('/review/a')
    await says('The review failed')
    expect(text()).toContain('3 batches failed in a row: You are out of quota.')
    expect(text()).toContain('700 strings are not reviewed')
    expect(text()).toContain('What was done is kept')
    expect(text()).not.toContain('codex login')
    expect(within(main()).getByRole('link', { name: 'Try it again' }).getAttribute('href')).toBe('/review?file=f1')
  })

  it('that gave up is not finished, also when it counts as stopped', async () => {
    put('stopped', ended({ pending: 700, failed: '3 batches failed in a row: no.' }))
    await open('/review/a')
    await says('The review was stopped')
    expect(text()).toContain('700 strings are not reviewed')
    expect(text()).not.toContain('The review is finished')
  })

  it('that was stopped by force has no result, and still what was done', async () => {
    put('stopped', GOING)
    await open('/review/a')
    await says('The review was stopped')
    expect(tiles()).toMatchObject({ approved: '3' })
    expect(server.to('GET /api/runs/a/reply')).toEqual([])
  })

  it('says so when the file to review again is gone', async () => {
    put('stopped', ended({ pending: 700 }), [])
    await open('/review/a')
    await says('woo-tr.po is not in your folder any more')
    expect(within(main()).queryByRole('button', { name: 'Review it again' })).toBeNull()
  })

  it('says why the review does not start again', async () => {
    put('stopped', ended({ pending: 700 }))
    server.refuse('POST /api/runs', 409, 'A run already works on woo-tr.po.')
    await open('/review/a')
    await says('not reviewed')
    fireEvent.click(button('Review it again'))
    await says('A run already works on woo-tr.po.')
    expect(location.pathname).toBe('/review/a')
  })

  it('that failed says why, and leads to another try with the file chosen', async () => {
    put('failed', [...START, { type: 'error', message: 'Claude is not signed in. Run claude and sign in.' }, { type: 'exit', code: 1 }])
    await open('/review/a')
    await says('Claude is not signed in. Run claude and sign in.')
    expect(text()).toContain('The review failed')
    expect(text()).toContain('What was done is kept')
    expect(text()).not.toContain('Latest strings')
    expect(within(main()).getByRole('link', { name: 'Try it again' }).getAttribute('href')).toBe('/review?file=f1')
    expect(text()).toContain('Fix the problem above, then try again.')
  })

  it('that failed without a word says that', async () => {
    put('failed', [])
    await open('/review/a')
    await says('It gave no reason')
    expect(text()).not.toContain('Fix the problem above')
    expect(text()).not.toContain('What was done is kept')
  })

  it('that failed, with its file gone, offers no other try of it', async () => {
    put('failed', [{ type: 'error', message: 'Not found.' }], [])
    await open('/review/a')
    await says('woo-tr.po is not in your folder any more')
    expect(within(main()).queryByRole('link', { name: 'Try it again' })).toBeNull()
  })

  it('that was lost says where its file may be', async () => {
    put('lost', GOING)
    await open('/review/a')
    await says('ended without a last word')
    expect(text()).toContain('may still be in your folder')
    expect(within(main()).getByRole('link', { name: 'Try it again' })).toBeDefined()
  })

  it.each([['nope', undefined], ['t', 'translate' as const]])('that is no review here says so (%s)', async (id, kind) => {
    if (kind) server.put({ id, kind })
    await open(`/review/${id}`)
    await says('There is no such review')
    expect(within(main()).getByRole('link', { name: 'Review a file' }).getAttribute('href')).toBe('/review')
  })
})

describe('the reply', () => {
  const reply = () => screen.getByRole('textbox', { name: 'Reply' }) as HTMLTextAreaElement
  const asks = () => server.to('GET /api/runs/a/reply').map(({ path }) => path.split('?')[1] ?? '')
  const copy = () => screen.getByRole('button', { name: 'Copy the reply' }) as HTMLButtonElement
  beforeEach(() => {
    server.put({ id: 'a', state: 'done', endedAt: T }, ended())
    server.reply = (query) => {
      const template = query.get('template') ?? 'approved'
      return { templates: ['approved', 'declined'], template, message: 'm', caution: '2 strings are flagged for you.', reply: `<b>${template}</b> for ${query.get('requester') ?? 'nobody'}` }
    }
  })

  it('is its source as text, with what to check first', async () => {
    await open('/review/a')
    await waitFor(() => expect(reply().value).toBe('<b>approved</b> for nobody'))
    expect(reply().readOnly).toBe(true)
    expect(main().querySelector('.ui-field b')).toBeNull()
    expect(text()).toContain('2 strings are flagged for you.')
    expect(asks()).toEqual([''])
  })

  it('is asked for again with another template', async () => {
    await open('/review/a')
    await waitFor(() => expect(reply().value).toContain('approved'))
    fireEvent.click(screen.getByRole('button', { name: /Template/ }))
    fireEvent.click(await screen.findByRole('option', { name: 'Declined' }))
    await waitFor(() => expect(reply().value).toBe('<b>declined</b> for nobody'))
    expect(asks()).toEqual(['', 'template=declined'])
  })

  it('is asked for once when the typing ends, keeps the field, and is not copied before it is right', async () => {
    let answer: (() => void) | undefined
    const direct = server.reply
    await open('/review/a')
    await waitFor(() => expect(reply().value).toContain('approved'))
    server.reply = (query, id) => new Promise((resolve) => (answer = () => resolve(json(direct(query, id)))))
    const requester = screen.getByRole('textbox', { name: 'Requester' }) as HTMLInputElement
    act(() => requester.focus())
    for (const value of ['j', 'ja', 'jane']) fireEvent.change(requester, { target: { value } })
    expect(copy().disabled).toBe(true)
    await waitFor(() => expect(asks()).toEqual(['', 'requester=jane']), { timeout: 3000 })
    expect(copy().disabled).toBe(true)
    expect(document.activeElement).toBe(requester)
    await act(async () => answer!())
    await waitFor(() => expect(reply().value).toBe('<b>approved</b> for jane'))
    expect(copy().disabled).toBe(false)
    expect(requester.value).toBe('jane')
  })

  it('says that it has no link and why, with the way to the user name', async () => {
    server.reply = () => ({ templates: ['approved'], template: 'approved', reply: 'I fixed 60 entries.', noLink: 'user' })
    await open('/review/a')
    await says('It has no link to your translations, because your WordPress.org user name is not set.')
    expect(within(main()).getByRole('link', { name: 'Set your user name' }).getAttribute('href')).toBe('/settings?tab=replies')
    cleanup()
    server.reply = () => ({ templates: ['approved'], template: 'approved', reply: 'I fixed 60 entries.', noLink: 'project' })
    await open('/review/a')
    await says('says which WordPress.org project it is from')
    expect(within(main()).queryByRole('link', { name: 'Set your user name' })).toBeNull()
  })

  it('leads nobody to the templates of another locale', async () => {
    server.reply = () => ({ templates: [], message: 'I fixed 60 entries.' })
    await open('/review/a')
    await says('No reply template for this locale yet.')
    await says('Choose this locale in the settings to make one.')
    expect(within(main()).queryByRole('link', { name: 'Make a template' })).toBeNull()
  })

  it('is the message alone where there is no template, and sends nobody to a terminal', async () => {
    server.reply = () => ({ templates: [], canMakeTemplate: true, message: 'I fixed 60 entries, <a href="https://x.test">here</a>.' })
    await open('/review/a')
    const message = (await screen.findByRole('textbox', { name: 'Message for the requester' })) as HTMLTextAreaElement
    expect(message.value).toBe('I fixed 60 entries, <a href="https://x.test">here</a>.')
    expect(text()).toContain('No reply template for this locale yet.')
    expect(within(main()).getByRole('link', { name: 'Make a template' }).getAttribute('href')).toBe('/settings?tab=replies')
    expect(text()).not.toMatch(/terminal app|Configuration/)
    expect(screen.queryByRole('textbox', { name: 'Requester' })).toBeNull()
  })

  it('shows why there is none', async () => {
    server.refuse('GET /api/runs/a/reply', 409, 'This run is over several files. Their replies are not in the web interface yet.')
    await open('/review/a')
    await says('This run is over several files.')
  })
})
