// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReviewEvent, ReviewSummary } from '../../src/progress/events.js'
import { barDone, barTotal, reduceReviewProgress } from '../../src/progress/review.js'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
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
const entries = (index: number, ...outcomes: string[]) => ({
  type: 'entries', index, entries: outcomes.map((outcome, i) => ({ key: `ctx\u0004${index}-${i}`, msgid: `String ${index}-${i}`, outcome, ...(outcome === 'flagged' ? { rules: ['glossary', 'title-case'] } : {}) })),
})
const START = [
  { type: 'job', pid: 42, command: 'review' },
  { type: 'run', id: 7, file: '/f/woo-tr.po' },
  { type: 'start', file: '/f/woo-tr.po', total: 1359, reviewable: 1200 },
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
  { type: 'batch-failed', index: 2, size: 25, reason: 'Claude did not answer', at: T + 240_000 },
  { type: 'batch-start', index: 3, of: 4, size: 25, at: T + 240_000 },
]
const SUMMARY: ReviewSummary = {
  file: '/f/woo-tr.po', locale: 'tr', total: 1359, skipped: 159, reviewed: 1200, problems: 90, needsReview: 0, approvable: 1110, unreviewed: 0,
  pending: 0, repaired: 60, written: 95, byRule: { glossary: 12, 'title-case': 70 }, byGroup: { glossary: 12 }, problemsFile: '/f/woo-tr-repaired.po',
}
const ended = (patch: Partial<ReviewSummary> = {}) => [...GOING, { type: 'done', summary: { ...SUMMARY, ...patch } }, { type: 'exit', code: 0 }]
const without = <K extends keyof ReviewSummary>(key: K) => ({ [key]: undefined }) as unknown as Partial<ReviewSummary>

describe('choosing a file', () => {
  it('takes one by dropping, choosing or picking, and has a place for an address that comes with Fetch', async () => {
    server.files = [fileInfo('woo-tr.po')]
    await open()
    await screen.findByRole('combobox', { name: 'File' })
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe('Review')
    expect(button('Choose a file')).toBeDefined()
    const address = within(main()).getByRole('textbox', { name: /translate\.wordpress\.org/ }) as HTMLInputElement
    expect(address.disabled).toBe(true)
    expect(text()).toContain('Comes with Fetch')
    expect(within(main()).queryByText(/^[px]$/)).toBeNull()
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
    server.files = [fileInfo('a.po'), fileInfo('b c.po')]
    await open('/review?file=b%20c.po')
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'File' }) as HTMLInputElement).value).toBe('b c.po'))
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
    expect(text()).toContain('No AI reviewer is set up')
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
    expect(text()).toContain('1,359 strings, 1,200 of them to review')
    expect(text()).toContain('50 strings were judged in an earlier review')
    // 6 from the batches, 244 from the memory, 50 from before.
    expect(text()).toContain('300 of 1,200')
    expect(text()).toContain('Batch 2 failed (25 entries): Claude did not answer')
  })

  it('shows the same after a reload in the middle, and when it was watched from the start', async () => {
    server.put({ id: 'a' })
    await open('/review/a')
    await says('Starting')
    await waitFor(() => expect(server.streams('a')).toBe(1))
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
    expect(rows).toEqual(['String 2-1Not reviewed', 'String 2-0Approved', 'String 1-3glossary, title-caseNeeds you', 'String 1-2Repaired', 'String 1-1Approved', 'String 1-0Approved'])
    expect(document.querySelector('.ui-entry [dir="auto"]')!.textContent).toBe('String 2-1')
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
    await waitFor(() => expect(server.streams('a')).toBe(1))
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
    await waitFor(() => expect(server.streams('a')).toBe(1))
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
  const put = (state: 'done' | 'stopped' | 'failed' | 'lost', events: Array<Record<string, unknown>>) => server.put({ id: 'a', state, endedAt: T }, events)

  it('has the counts, what was found, and the file', async () => {
    put('done', ended({ needsReview: 4, skippedRules: ['no "the"'] }))
    server.results.set('a', [fileInfo('woo-tr-repaired.po', 'r1')])
    await open('/review/a')
    await says('woo-tr-repaired.po')
    expect(tiles()).toEqual({ 'can be approved': '1,110', repaired: '60', 'need you': '35', 'not translated yet': '159' })
    expect(text()).toContain('title-case 70 · glossary 12')
    expect(text()).toContain('4 of them are guesses of the rules')
    expect(text()).toContain('no "the"')
    expect(within(main()).getByRole('link', { name: 'Review another file' }).getAttribute('href')).toBe('/review')
  })

  it('downloads the file with the token in the header, and never in an address', async () => {
    put('done', ended())
    server.results.set('a', [fileInfo('woo-tr-repaired.po', 'r1')])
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
    server.results.set('a', [fileInfo('woo-tr-repaired.po', 'r1')])
    server.refuse('GET /api/files/r1', 403, 'The file is not in the folder for your files.')
    await open('/review/a')
    await says('woo-tr-repaired.po')
    fireEvent.click(button('Download'))
    await waitFor(() => expect(document.body.textContent).toContain('The file is not in the folder for your files.'))
  })

  it('shows the file in its folder, and says so when there is no desktop for it', async () => {
    put('done', ended())
    server.results.set('a', [fileInfo('woo-tr-repaired.po', 'r1')])
    server.opensFolder = false
    await open('/review/a')
    await says('woo-tr-repaired.po')
    fireEvent.click(button('Show in folder'))
    await waitFor(() => expect(document.body.textContent).toContain('could not be opened'))
    expect(server.to('POST /api/files/r1/reveal')).toHaveLength(1)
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
    server.files = [fileInfo('other.po'), fileInfo('woo-tr.po')]
    put('stopped', [...ended({ pending: 700 }).slice(0, -2), { type: 'stopping', at: T }, ...ended({ pending: 700 }).slice(-2)])
    await open('/review/a')
    await says('700 strings are not reviewed')
    expect(text()).toContain('The review was stopped')
    expect(tiles()).toMatchObject({ repaired: '60' })
    fireEvent.click(button('Review it again'))
    await waitFor(() => expect(location.pathname).toBe('/review/started-2'))
    expect(bodyOf('POST /api/runs')).toEqual({ kind: 'review', fileId: 'id-of-woo-tr.po', noAi: false, fresh: false })
  })

  // The stop came while the last batch ran, so there is nothing to go on with.
  it('that was stopped with nothing left to do is finished', async () => {
    put('stopped', [...GOING, { type: 'stopping', at: T }, { type: 'done', summary: SUMMARY }, { type: 'exit', code: 0 }])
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
    put('stopped', ended({ pending: 700 }))
    await open('/review/a')
    await says('several batches in a row failed')
  })

  it('that was stopped by force has no result, and still what was done', async () => {
    put('stopped', GOING)
    await open('/review/a')
    await says('The review was stopped')
    expect(tiles()).toMatchObject({ approved: '3' })
    expect(server.to('GET /api/runs/a/reply')).toEqual([])
  })

  it.each([
    ['is not in the folder any more', () => {}, 'woo-tr.po is not in your folder any more'],
    ['cannot be started', () => {
      server.files = [fileInfo('woo-tr.po')]
      server.refuse('POST /api/runs', 409, 'A run already works on woo-tr.po.')
    }, 'A run already works on woo-tr.po.'],
  ])('says so when the file to review again %s', async (_, prepare, words) => {
    put('stopped', ended({ pending: 700 }))
    prepare()
    await open('/review/a')
    await says('not reviewed')
    fireEvent.click(button('Review it again'))
    await says(words)
    expect(location.pathname).toBe('/review/a')
  })

  it('that failed says why, and leads to another try with the file chosen', async () => {
    put('failed', [...START, { type: 'error', message: 'Claude is not signed in. Run claude and sign in.' }, { type: 'exit', code: 1 }])
    await open('/review/a')
    await says('Claude is not signed in. Run claude and sign in.')
    expect(text()).toContain('The review failed')
    expect(text()).toContain('What was done is kept')
    expect(text()).not.toContain('Latest strings')
    expect(within(main()).getByRole('link', { name: 'Try it again' }).getAttribute('href')).toBe('/review?file=woo-tr.po')
  })

  it('that failed without a word says that', async () => {
    put('failed', [])
    await open('/review/a')
    await says('It gave no reason')
    expect(text()).not.toContain('What was done is kept')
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
      return { templates: ['approved', 'declined'], template, message: 'm', caution: '2 entries are flagged for you.', reply: `<b>${template}</b> for ${query.get('requester') ?? 'nobody'}` }
    }
  })

  it('is its source as text, with what to check first', async () => {
    await open('/review/a')
    await waitFor(() => expect(reply().value).toBe('<b>approved</b> for nobody'))
    expect(reply().readOnly).toBe(true)
    expect(main().querySelector('.ui-field b')).toBeNull()
    expect(text()).toContain('2 entries are flagged for you.')
    expect(asks()).toEqual([''])
  })

  it('is asked for again with another template', async () => {
    await open('/review/a')
    await waitFor(() => expect(reply().value).toContain('approved'))
    fireEvent.click(screen.getByRole('button', { name: /Template/ }))
    fireEvent.click(await screen.findByRole('option', { name: 'declined' }))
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

  it('is the message alone where there is no template, with the way to make one', async () => {
    server.reply = () => ({ templates: [], message: 'I fixed 60 entries, <a href="">here</a>.' })
    await open('/review/a')
    const message = (await screen.findByRole('textbox', { name: 'Message for the requester' })) as HTMLTextAreaElement
    expect(message.value).toBe('I fixed 60 entries, <a href="">here</a>.')
    expect(text()).toContain('No reply template')
    expect(screen.queryByRole('textbox', { name: 'Requester' })).toBeNull()
  })

  it('shows why there is none', async () => {
    server.refuse('GET /api/runs/a/reply', 409, 'This run is over several files. Their replies are not in the web interface yet.')
    await open('/review/a')
    await says('This run is over several files.')
  })
})
