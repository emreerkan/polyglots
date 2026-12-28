// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SetupInfo } from '../../src/serve/api-types.js'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { fakeRuns, type FakeRuns } from './fake-runs.js'

let server: FakeRuns

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
})
afterEach(() => {
  cleanup()
  session.end()
  vi.useRealTimers()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open() {
  history.replaceState(null, '', '/')
  await session.start()
  render(<App />)
  await act(async () => {})
}
const main = () => screen.getByRole('main')
const text = () => main().textContent!.replace(/\s+/g, ' ')
const says = (words: string) => waitFor(() => expect(text()).toContain(words))
const panel = (name: string) => screen.findByRole('region', { name })
const links = (inside: HTMLElement) => within(inside).queryAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])
const T = 1_798_000_000_000
const setup = (missing: Array<keyof SetupInfo['steps']>, unknown: Array<keyof SetupInfo['steps']> = []): void => {
  const { steps } = server.info.setup
  for (const step of missing) steps[step] = 'missing'
  for (const step of unknown) steps[step] = 'unknown'
}

describe('the runs that go on', () => {
  const START = [{ type: 'start', file: '/f/woo-tr.po', total: 100, reviewable: 100, project: 'Plugins - WooCommerce' }]
  const batch = (type: string, index: number, at: number) => ({ type, index, of: 4, size: 25, problems: 0, translated: 25, fuzzy: 0, at })

  it('come first and are live, each a link by the title of its window', async () => {
    server.put({ id: 'old', title: 'old.po', state: 'done', startedAt: T + 5, endedAt: T + 9 })
    server.put({ id: 'a b', title: 'woo-tr.po' }, [...START, batch('batch-start', 1, T), batch('batch-done', 1, T + 120_000), batch('batch-start', 2, T + 120_000)])
    await open()
    const now = await panel('Running now')
    await waitFor(() => expect(links(now)).toEqual([['Plugins - WooCommerce', '/review/a%20b']]))
    expect(now.textContent).toContain('Review')
    expect(now.textContent).toContain('Running')
    expect(now.textContent).toContain('Batch 2 of 4about 6 minutes left')
    expect(now.compareDocumentPosition(await panel('Recent runs'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

    await waitFor(() => expect(server.streams()).toBe(1))
    await act(async () => {
      server.emit('a b', batch('batch-done', 2, T + 240_000))
      server.emit('a b', batch('batch-start', 3, T + 240_000))
    })
    await waitFor(() => expect(now.textContent).toContain('Batch 3 of 4about 4 minutes left'))

    await act(async () => {
      server.emit('a b', { type: 'paused', at: T })
      server.change('a b', { state: 'paused' })
    })
    await waitFor(() => expect(now.textContent).toContain('Paused'))
    expect(now.textContent).toContain('pauses after this batch')

    await act(async () => server.change('a b', { state: 'done', endedAt: T + 999_999 }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Running now' })).toBeNull())
    expect(links(await panel('Recent runs')).map(([, href]) => href)).toEqual(['/review/a%20b', '/review/old'])
  })

  it('make no guess of the time before a batch has ended', async () => {
    server.put({ id: 'a' }, [...START, batch('batch-start', 1, T)])
    await open()
    const now = await panel('Running now')
    await waitFor(() => expect(now.textContent).toContain('Batch 1 of 4Estimating after the first batch'))
    expect(now.querySelector('.ui-progress-working')).not.toBeNull()
  })

  it('say how far a translate is', async () => {
    server.put({ id: 't', kind: 'translate', title: 't.po' }, [{ type: 'start', file: 't.po', total: 9, pending: 9 }, batch('batch-start', 1, T), batch('batch-done', 1, T), batch('batch-start', 2, T)])
    await open()
    const now = await panel('Running now')
    await waitFor(() => expect(now.textContent).toContain('Batch 2 of 4'))
    expect(links(now)).toEqual([['t.po', '/translate/t']])
  })

  it('say how many files of a run over several are finished', async () => {
    const item = (file: string) => ({ item: { input: file, file } })
    server.put({ id: 'f', kind: 'fetch', title: 'Akismet and Jetpack' }, [{ type: 'item-start', ...item('a') }, { type: 'item-start', ...item('b') }, { ...START[0], ...item('a') }, { type: 'item-end', ...item('a') }])
    await open()
    const now = await panel('Running now')
    await waitFor(() => expect(now.textContent).toContain('1 file finished'))
    // The name of one file is not that of the whole run.
    expect(links(now)).toEqual([['Akismet and Jetpack', '/fetch/f']])
  })

  it('say of how many files, once the fetch has looked up its projects', async () => {
    const item = (file: string) => ({ item: { input: file, file } })
    const ready = (slug: string) => ({ type: 'check', input: slug, state: 'checked', results: [{ input: slug, state: 'ready', type: 'wp-themes', slug, count: 5 }] })
    server.put({ id: 'f', kind: 'fetch', title: 'a and 3 more' }, [
      { type: 'projects', get: 'waiting', locale: 'tr', parallel: 2, inputs: ['a', 'b', 'c', 'd'] },
      ready('a'), ready('b'), ready('c'), { type: 'check', input: 'd', state: 'checked', results: [{ input: 'd', state: 'empty', reason: 'nothing' }] },
      ...['a', 'b', 'c'].map((input) => ({ type: 'download', input, state: 'downloaded', result: { state: 'fetched', file: input } })),
      { type: 'item-start', ...item('a') }, { type: 'item-end', ...item('a'), outcome: { state: 'done', summary: { reviewed: 5, pending: 0 } } },
      { type: 'item-start', ...item('b') }, { ...START[0], ...item('b') }, { ...batch('batch-start', 1, T), ...item('b') },
    ])
    await open()
    const now = await panel('Running now')
    // The one with no string to work on is no file.
    await waitFor(() => expect(now.textContent).toContain('1 of 3 files'))
    const bar = within(now).getByRole('progressbar')
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['1', '3'])
    await act(async () => server.emit('f', { type: 'paused', at: T }))
    await waitFor(() => expect(now.textContent).toContain('pauses after this batch'))
    await act(async () => server.emit('f', { ...batch('batch-done', 1, T), ...item('b') }))
    await waitFor(() => expect(now.textContent).not.toContain('pauses after this batch'))
  })

  const ofRuns = () => server.asked.filter(({ path }) => /^\/api\/runs\/\w/.test(path))
  const items = (now: HTMLElement) => within(now).getAllByRole('listitem')
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  /** Eight, the last of them started first, each in a batch of its own number. */
  const putEight = (): void => ids.forEach((id, i) => server.put({ id, title: `${id}.po`, startedAt: T - i }, [{ ...START[0], project: undefined }, { ...batch('batch-start', (i % 4) + 1, T), of: 9 }]))

  it('are all followed live, by one stream, in the order they started', async () => {
    putEight()
    await open()
    const now = await panel('Running now')
    await waitFor(() => expect(items(now).map((item) => /Batch \d of 9/.exec(item.textContent!)?.[0])).toEqual([4, 3, 2, 1, 4, 3, 2, 1].map((n) => `Batch ${n} of 9`)))
    expect(links(now).map(([, href]) => href)).toEqual([...ids].reverse().map((id) => `/review/${id}`))
    expect(within(now).getAllByRole('progressbar')).toHaveLength(8)
    await waitFor(() => expect(server.streams()).toBe(1))

    const before = ofRuns().length
    await act(async () => {
      server.emit('a', { ...batch('batch-start', 7, T), of: 9 })
      server.emit('h', { ...batch('batch-start', 8, T), of: 9 })
    })
    await waitFor(() => expect(items(now).at(-1)!.textContent).toContain('Batch 7 of 9'))
    expect(items(now)[0]!.textContent).toContain('Batch 8 of 9')
    // The stream has brought it, and no run was asked about.
    expect(ofRuns()).toHaveLength(before)
  })

  it('leave the list one by one, into the recent ones, and nothing of the others is loaded anew', async () => {
    for (const [i, id] of ['a', 'b', 'c'].entries()) server.put({ id, title: `${id}.po`, startedAt: T + i }, [{ ...START[0], project: undefined }, batch('batch-start', 2, T)])
    await open()
    const now = await panel('Running now')
    await waitFor(() => expect(within(now).getAllByRole('progressbar').map((bar) => bar.getAttribute('aria-label'))).toEqual(Array(3).fill('Batch 2 of 4')))
    const last = items(now)[2]
    const seen: string[] = []
    const watching = new MutationObserver(() => {
      // Each run in one of the two lists, and in one only, at every moment.
      seen.push(within(main()).getAllByRole('link').map((a) => a.getAttribute('href')!).filter((href) => href.startsWith('/review/')).sort().join(' '))
      if (text().includes('Looking how far it is') || text().includes('Loading')) seen.push('loads')
    })
    watching.observe(main(), { childList: true, subtree: true, characterData: true })
    await act(async () => server.change('a', { state: 'done', endedAt: T + 50 }))
    await waitFor(() => expect(links(now).map(([, href]) => href)).toEqual(['/review/b', '/review/c']))
    expect(links(await panel('Recent runs')).map(([, href]) => href)).toEqual(['/review/a'])
    // The one that is left has the size of a single run again.
    await act(async () => server.change('b', { state: 'failed', endedAt: T + 60 }))
    await waitFor(() => expect(links(now).map(([, href]) => href)).toEqual(['/review/c']))
    expect(links(await panel('Recent runs')).map(([, href]) => href)).toEqual(['/review/b', '/review/a'])
    watching.disconnect()
    expect(items(now)).toEqual([last])
    expect(now.textContent).toContain('Batch 2 of 4')
    expect([...new Set(seen)]).toEqual(['/review/a /review/b /review/c'])
  })

  it('have a new one of another window among them by itself, and keep one that is paused, with its time', async () => {
    const { startedAt } = { startedAt: Date.now() - 754_000 }
    server.put({ id: 'a', title: 'a.po', state: 'paused', startedAt }, [{ ...START[0], project: undefined }, { ...batch('batch-start', 1, startedAt), t: startedAt }, { ...batch('batch-done', 1, startedAt + 60_000), t: startedAt + 60_000 }, { type: 'paused', at: startedAt + 60_000, t: startedAt + 60_000 }])
    await open()
    const now = await panel('Running now')
    await waitFor(() => expect(now.textContent).toContain('Paused after 1:00'))
    server.put({ id: 'b', title: 'b.po', startedAt: startedAt + 1 }, [START[0]!])
    act(() => server.tell('jobs'))
    await waitFor(() => expect(items(now)).toHaveLength(2))
    expect(now.textContent).toContain('Paused after 1:00')
    await waitFor(() => expect(items(now)[1]!.textContent).toMatch(/Running for 12:3\d/))
  })

  describe('with the focus on one that ends', () => {
    const frame = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    const focused = () => document.activeElement!.getAttribute('href')
    async function focusOn(href: string) {
      for (const id of ['a', 'b']) server.put({ id, title: `${id}.po` }, START.map((e) => ({ ...e, project: undefined })))
      await open()
      const now = await panel('Running now')
      await waitFor(() => expect(within(now).getAllByRole('progressbar')).toHaveLength(2))
      act(() => within(now).getAllByRole('link').find((a) => a.getAttribute('href') === href)!.focus())
    }
    const end = async (id: string) => {
      await act(async () => server.change(id, { state: 'done', endedAt: T + 50 }))
      await waitFor(async () => expect(links(await panel('Recent runs')).map(([, href]) => href)).toContain(`/review/${id}`))
      await frame()
    }

    it('has it on the same run in the recent ones, and does not scroll for it', async () => {
      await focusOn('/review/a')
      const focus = vi.spyOn(HTMLElement.prototype, 'focus')
      await end('a')
      // The table gives it to the row with the link in it.
      const row = document.activeElement!.closest('tr')!
      expect(row.querySelector('a')!.getAttribute('href')).toBe('/review/a')
      expect((await panel('Recent runs')).contains(row)).toBe(true)
      expect(focus.mock.calls).toContainEqual([{ preventScroll: true }])
    })

    it('leaves it on the other when that goes on', async () => {
      await focusOn('/review/b')
      await end('a')
      expect((await panel('Running now')).contains(document.activeElement)).toBe(true)
      expect(focused()).toBe('/review/b')
    })

    it('takes nothing from a person who has gone elsewhere', async () => {
      await focusOn('/review/a')
      act(() => within(main()).getByRole('link', { name: 'Review a file' }).focus())
      await end('a')
      expect(focused()).toBe('/review')
    })

    it('leaves it nowhere for a person who has clicked on nothing', async () => {
      await focusOn('/review/a')
      act(() => (document.activeElement as HTMLElement).blur())
      await frame()
      await end('a')
      expect(document.activeElement).toBe(document.body)
    })
  })

  // `p` and `x` mean the run of the screen, and here is none that they could mean.
  it.each([1, 3])('are told nothing by a letter, with %s of them', async (n) => {
    for (const id of ids.slice(0, n)) server.put({ id, title: `${id}.po` }, START)
    await open()
    await waitFor(async () => expect(links(await panel('Running now'))).toHaveLength(n))
    for (const key of ['p', 'x']) fireEvent.keyDown(document.body, { key })
    await act(async () => {})
    expect(server.asked.filter(({ method }) => method === 'POST')).toEqual([])
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('have those of a terminal among them, with no way in, and say why', async () => {
    server.elsewhere = [{ elsewhere: true, runId: 4, kind: 'translate', title: 'far.po', startedAt: T }]
    await open()
    const now = await panel('Running now')
    expect(links(now)).toEqual([])
    expect(now.textContent).toContain('far.po')
    expect(now.textContent).toContain('In a terminal')
    expect(now.textContent).toContain('outside this window')
    expect(text()).not.toContain('No run yet')
  })

  // The server has no word of these: it tells of its own jobs only.
  it('are asked for again now and then, and when the person comes back, so that one of a terminal comes and goes by itself', async () => {
    vi.useFakeTimers()
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
    const lists = () => server.to('GET /api/runs').length
    await open()
    await pass(1500)
    expect(text()).toContain('No run yet')
    server.elsewhere = [{ elsewhere: true, runId: 4, kind: 'review', title: 'far.po', startedAt: T }]
    const before = lists()
    await pass(15_000)
    expect(lists()).toBe(before + 1)
    expect(text()).toContain('far.po')
    server.elsewhere = []
    act(() => void window.dispatchEvent(new Event('focus')))
    await pass(0)
    expect(lists()).toBe(before + 2)
    expect(text()).not.toContain('far.po')
    // Not while nobody can see it.
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await pass(60_000)
    expect(lists()).toBe(before + 2)
  })

  // The notice above the page says that polyglots does not run, and the list is
  // asked for as soon as it does.
  it('are not asked for while polyglots is gone, which would put a second word of it here', async () => {
    vi.useFakeTimers()
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
    server.put({ id: 'a' }, START)
    await open()
    await pass(1500)
    const before = server.to('GET /api/runs').length
    for (const route of ['GET /api/events', 'GET /api/runs']) server.refuse(route, 500, 'Not now.')
    server.dropStreams()
    await pass(40_000)
    act(() => void window.dispatchEvent(new Event('focus')))
    await pass(0)
    expect(server.to('GET /api/runs').length).toBe(before)
    expect(text()).not.toContain('Not now.')
    server.allow('GET /api/runs')
    server.allow('GET /api/events')
    await pass(6000)
    expect(server.to('GET /api/runs').length).toBeGreaterThan(before)
  })

  it('say it when a run stops by itself', async () => {
    server.put({ id: 'a', state: 'stopping' }, [...START, { type: 'error', message: 'signed out' }, { type: 'stopping', cause: 'refused', at: 1 }])
    await open()
    const now = await panel('Running now')
    await waitFor(() => expect(now.textContent).toContain('stops by itself'))
  })
})

describe('the runs that are over', () => {
  it('say how each ended, a failure with its reason, the last to end first', async () => {
    server.put({ id: 'd', title: 'd.po', state: 'done', startedAt: 1, endedAt: T + 40 })
    server.put({ id: 's', title: 's.po', state: 'stopped', startedAt: 2, endedAt: T + 30 })
    server.put({ id: 'f', title: 'f.po', kind: 'translate', state: 'failed', startedAt: 3, endedAt: T + 20, reason: 'ChatGPT is not signed in. Run codex login.\nat line 4' })
    server.put({ id: 'l', title: 'l.po', kind: 'fetch', state: 'lost', startedAt: 4, endedAt: T + 10 })
    await open()
    const rows = within(await panel('Recent runs')).getAllByRole('row').slice(1).map((row) => [...row.children].slice(0, 2).map((cell) => cell.textContent))
    expect(rows).toEqual([
      ['d.poReview', 'Finished'],
      ['s.poReview', 'Stopped'],
      ['f.poTranslate', 'FailedChatGPT is not signed in. Sign in to ChatGPT in its own app or terminal, then try again.'],
      ['l.poFetch', 'Broke off'],
    ])
  })

  it('are drawn twenty at a time', async () => {
    for (let i = 0; i < 700; i++) server.put({ id: `r${i}`, title: `r${i}.po`, state: 'done', startedAt: i, endedAt: i })
    await open()
    const recent = await panel('Recent runs')
    expect(links(recent)).toHaveLength(20)
    expect(links(recent)[0]![0]).toBe('r699.po')
    fireEvent.click(within(recent).getByRole('button', { name: 'Show 20 more' }))
    expect(links(recent)).toHaveLength(40)
    // None of them is asked about.
    expect(server.asked.filter(({ path }) => /^\/api\/runs\/\w/.test(path))).toEqual([])
  })
})

describe('what to do next', () => {
  it('is the setup, when what no run can do without is missing', async () => {
    // Somebody who has seen the setup already, which opens by itself but once.
    server.info.setup.finished = true
    setup(['locale', 'glossary'], ['provider', 'memory'])
    await open()
    await says('Set polyglots up first')
    expect(within(main()).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Set up', '/setup']])
    expect(text()).toContain('Missing: locale, glossary.')
  })

  it('is a review or a fetch, when there is no run yet', async () => {
    setup([], ['memory'])
    await open()
    await says('No run yet')
    expect(within(main()).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Review a file', '/review'], ['Fetch from translate.wordpress.org', '/fetch']])
    expect(text()).not.toContain('Missing')
  })

  it('has the rest of the setup beside it, and with runs too', async () => {
    setup(['keys', 'rules'])
    server.put({ id: 'd', state: 'done', endedAt: T })
    await open()
    await says('The setup is not complete')
    expect(text()).toContain('Missing: machine translation, locale rules.')
    expect(within(main()).getByRole('link', { name: 'Set up' }).getAttribute('href')).toBe('/setup')
    expect(within(main()).getByRole('link', { name: 'Review a file' })).toBeDefined()
    await act(async () => {
      server.info.setup.steps.keys = server.info.setup.steps.rules = 'done'
      server.tell('setup')
    })
    await waitFor(() => expect(text()).not.toContain('The setup is not complete'))
  })

  // Many locales have no rules to fetch at all: it would stand there for ever.
  it('is nothing of the setup, once the person has been through it and a review can start', async () => {
    setup(['keys', 'memory', 'rules'])
    server.info.setup.finished = true
    server.put({ id: 'd', state: 'done', endedAt: T })
    await open()
    await panel('Recent runs')
    await waitFor(() => expect(server.to('GET /api/system/info').length).toBeGreaterThan(1))
    expect(text()).not.toContain('The setup is not complete')
    await act(async () => {
      server.info.setup.steps.glossary = 'missing'
      server.tell('setup')
    })
    await says('The setup is not complete')
    // And of the others still not a word.
    expect(text()).toContain('Missing: glossary.')
  })

  it('is to wait a moment, while what is missing is on its way', async () => {
    setup(['glossary', 'rules'])
    server.info.setup.coming = ['glossary', 'rules']
    await open()
    await says('Still being fetched: glossary, locale rules.')
    expect(text()).not.toContain('Missing')
    expect(text()).not.toContain('Set polyglots up first')
    await act(async () => {
      setup(['glossary', 'rules'])
      delete server.info.setup.coming
      server.tell('setup')
    })
    await says('Missing: glossary, locale rules.')
    expect(text()).not.toContain('Still being fetched')
  })

  it('says what is wrong with the settings', async () => {
    server.info.problem = 'The folder cannot be made.'
    await open()
    await says('The folder cannot be made.')
  })

  it('does not say that there is no run while it does not know', async () => {
    server.refuse('GET /api/runs', 500, 'Not now.')
    await open()
    await says('Not now.')
    expect(text()).not.toContain('No run yet')
  })
})
