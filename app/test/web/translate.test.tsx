// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranslateSummary } from '../../src/progress/events.js'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { fakeRuns, fileInfo, type FakeRuns } from './fake-runs.js'

// The Translate screen in the whole page. What it shares with Review, the file
// and the controls of a run, is in review.test.tsx.

let server: FakeRuns

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(path = '/translate') {
  history.replaceState(null, '', path)
  await session.start()
  render(<App />)
  await act(async () => {})
}
const main = () => screen.getByRole('main')
const text = () => main().textContent!.replace(/\s+/g, ' ')
const says = (words: string | RegExp) => waitFor(() => (typeof words === 'string' ? expect(text()).toContain(words) : expect(text()).toMatch(words)))
const button = (name: string) => within(main()).getByRole('button', { name })
const radio = (name: string | RegExp) => within(main()).getByRole('radio', { name }) as HTMLInputElement
const bodies = () => server.to('POST /api/runs').map(({ body }) => JSON.parse(String(body)) as unknown)
const tiles = () => Object.fromEntries([...document.querySelectorAll('.ui-stat')].map((t) => [t.querySelector('small')!.textContent, t.querySelector('b')!.textContent]))

const T = 1_798_000_000_000
const START = [
  { type: 'job', pid: 42, command: 'translate' },
  { type: 'run', id: 7, file: '/f/woo-tr.po' },
  { type: 'start', file: '/f/woo-tr.po', total: 500, pending: 120, project: 'Plugins - WooCommerce', locale: 'tr' },
  { type: 'tm-hit', count: 20 },
  { type: 'entries', entries: [{ key: 'm', msgid: 'Cart', outcome: 'memory', text: 'Sepet' }] },
]
/** In its third batch of four, two minutes for each. */
const GOING = [
  ...START,
  { type: 'batch-start', index: 1, of: 4, size: 25, at: T },
  { type: 'entries', index: 1, entries: [{ key: 'a\u0004x', msgid: 'Checkout', outcome: 'drafted', text: 'Ödeme' }, { key: 'b', msgid: 'Order', outcome: 'fuzzy', from: 'engine', text: 'Sipariş', reason: 'two readings' }] },
  { type: 'batch-done', index: 1, translated: 25, fuzzy: 5, at: T + 120_000 },
  { type: 'batch-start', index: 2, of: 4, size: 25, at: T + 120_000 },
  { type: 'entries', index: 2, entries: [{ key: 'c', msgid: 'Refund', outcome: 'skipped' }] },
  { type: 'batch-skipped', index: 2, size: 25, reason: 'Claude did not answer (run: claude auth login)', at: T + 240_000 },
  { type: 'batch-start', index: 3, of: 4, size: 25, at: T + 240_000 },
  { type: 'batch-phase', index: 3, phase: 'reviewing', at: T + 250_000 },
]
const SUMMARY: TranslateSummary = { file: '/f/woo-tr.po', total: 500, pending: 120, fromTm: 20, translated: 75, fuzzy: 12, skipped: 25 }
const ended = (patch: Partial<TranslateSummary> = {}) => [...GOING, { type: 'done', summary: { ...SUMMARY, ...patch } }, { type: 'exit', code: 0 }]

describe('choosing a file to translate', () => {
  beforeEach(() => void (server.files = [fileInfo('a.po', 'f1')]))

  it('shows the file that was chosen, and that the start comes next', async () => {
    await open()
    await screen.findByRole('combobox', { name: 'File' })
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'b.po')], configurable: true })
    fireEvent.change(input)
    await waitFor(() => expect(document.querySelector('.ui-file')?.textContent).toBe('b.po1,359 stringsReady'))
    await waitFor(() => expect(document.activeElement).toBe(button('Start the translation')))
    expect(button('Start the translation').className).toContain('ui-button-pulsing')
  })

  // The one way in which a translate loses what a person wrote.
  it('says before the start that fuzzy strings are written over', async () => {
    await open('/translate?file=f1')
    await says('Fuzzy strings are written over')
    expect(text()).toContain('also where somebody has corrected that text')
    expect(button('Start the translation')).toBeDefined()
    fireEvent.click(radio(/^Everything/))
    await says('Every translation in the file is written over')
    expect(text()).not.toContain('Fuzzy strings are written over')
  })

  // With the memory alone nothing else is touched, whichever strings are chosen.
  it.each(['chosen here', 'of the settings'])('says before the start what the memory alone writes over: %s', async (how) => {
    if (how === 'of the settings') server.engines = { ...server.engines, chosen: 'none' }
    await open('/translate?file=f1')
    await waitFor(() => radio(/^Translation memory only/))
    if (how === 'chosen here') fireEvent.click(radio(/^Translation memory only/))
    for (const mode of [/^Everything/, /^What is missing/]) {
      fireEvent.click(radio(mode))
      await says('Only strings that the memory has are written over')
      expect(text()).toContain('The others stay as they are.')
      expect(text()).not.toContain('Fuzzy strings are written over')
      expect(text()).not.toContain('Every translation in the file is written over')
    }
    expect(text()).toContain('What the memory does not have stays as it is. No AI is asked.')
  })

  it('starts with the engine of the settings when none is chosen, and once', async () => {
    await open('/translate?file=f1')
    await waitFor(() => expect(radio(/^DeepL/).checked).toBe(true))
    expect(text()).toContain('Claude reviews every draft')
    act(() => {
      button('Start the translation').click()
      button('Start the translation').click()
    })
    await waitFor(() => expect(location.pathname).toBe('/translate/started-1'))
    expect(bodies()).toEqual([{ kind: 'translate', fileId: 'f1', mode: 'pending', fresh: false }])
  })

  it('starts with the choices that were made', async () => {
    await open('/translate?file=f1')
    await waitFor(() => radio(/^Translation memory only/))
    fireEvent.click(radio(/^Everything/))
    fireEvent.click(radio(/^Translation memory only/))
    // Nobody reviews what the memory has.
    expect(text()).not.toContain('reviews every draft')
    fireEvent.click(screen.getByRole('checkbox', { name: 'From the start' }))
    fireEvent.click(button('Start the translation'))
    await waitFor(() => expect(bodies()).toEqual([{ kind: 'translate', fileId: 'f1', mode: 'all', engine: 'none', fresh: true }]))
  })

  it('says what an engine still needs, and why the server does not start it', async () => {
    await open('/translate?file=f1')
    await waitFor(() => radio(/^OpenAI/))
    fireEvent.click(radio(/^OpenAI/))
    await says('OpenAI: It needs an API key first.')
    expect(within(main()).getByRole('link', { name: 'Open the settings' }).getAttribute('href')).toBe('/settings?tab=ai')
    fireEvent.click(button('Start the translation'))
    await says('OpenAI needs an API key. Add it in the settings')
    expect(location.pathname).toBe('/translate')
  })

  it('says when nothing runs the local model that is chosen', async () => {
    server.engines = { chosen: 'local', engines: [{ id: 'local', model: 'qwen3:8b', needs: 'program' }, { id: 'none' }] }
    await open('/translate?file=f1')
    await says('A model on this computer: The program for local models does not answer. Start it, or choose another service.')
  })

  it('says that drafts are not reviewed when no reviewer is set up', async () => {
    server.info = { ...server.info, reviewer: 'none' }
    await open()
    await says('every draft is written as fuzzy, for you to check')
  })

  it('asks for a file first, and lists the translations of before', async () => {
    server.put({ id: 'r', kind: 'review', title: 'reviewed.po' })
    server.put({ id: 't', kind: 'translate', title: 'translated.po', state: 'done', endedAt: 1 })
    await open()
    await waitFor(() => button('Start the translation'))
    fireEvent.click(button('Start the translation'))
    await says('Choose a file first.')
    const table = await screen.findByRole('grid', { name: 'Recent translations' })
    expect(within(table).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/translate/t'])
  })
})

describe('a translation that goes on', () => {
  it('has its numbers, its batch, what it does and the time that is left', async () => {
    server.put({ id: 'a', kind: 'translate' }, GOING)
    await open('/translate/a')
    await says('Batch 3 of 4')
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toBe('Plugins - WooCommerce')
    expect(tiles()).toEqual({ translated: '25', fuzzy: '5', 'from memory': '20', 'not translated': '25' })
    const bar = within(main()).getByRole('progressbar')
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['70', '120'])
    expect(text()).toContain('reviews the drafts · about 4 minutes left')
    expect(text()).toContain('Batch 2 failed (25 strings): Claude did not answer. Sign in to Claude')
  })

  it('says when the last sign came from inside the batch, and how long that lasts', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(T + 310_000)
    server.put({ id: 'a', kind: 'translate', startedAt: T - 5000 }, GOING)
    await open('/translate/a')
    await says('Batch 3 of 4 · 1:10')
    expect(text()).toContain('Running for 5:15')
    expect(text()).toContain('Last sign of life: 1:00 ago')
  })

  it('says how often the reviewer has looked something up', async () => {
    server.put({ id: 'a', kind: 'translate' }, [...GOING, { type: 'activity', index: 3, lookups: 12, at: T + 300_000 }])
    await open('/translate/a')
    await says('12 lookups in the memory and glossary')
  })

  it('makes no guess in its first batch', async () => {
    server.put({ id: 'a', kind: 'translate' }, [...START, { type: 'batch-start', index: 1, of: 4, size: 25, at: T }])
    await open('/translate/a')
    await says('Batch 1 of 4')
    expect(text()).toContain('Estimating after the first batch')
    expect(text()).not.toMatch(/left|sign of life/)
  })

  it('shows the latest strings with their translations, in their language', async () => {
    server.put({ id: 'a', kind: 'translate' }, GOING)
    await open('/translate/a')
    await says('Latest strings')
    const rows = [...main().querySelectorAll('.ui-entry')].map((row) => row.textContent)
    expect(rows).toEqual(['RefundNot translated', 'OrderSipariş · two readingsFuzzy', 'CheckoutÖdemeTranslated', 'CartSepetFrom memory'])
    expect(main().querySelector('.ui-entry bdi')!.getAttribute('lang')).toBe('tr')
  })

  it('is paused and stopped, with a question that says what is kept', async () => {
    server.put({ id: 'a', kind: 'translate' }, GOING)
    await open('/translate/a')
    await waitFor(() => button('Pause'))
    act(() => server.emit('a', { type: 'paused', at: T }))
    await says('pauses after this batch')
    act(() => server.emit('a', { type: 'batch-done', index: 3, translated: 25, fuzzy: 0, at: T }))
    await says('Paused after batch 3 of 4')
    fireEvent.click(button('Stop'))
    expect(screen.getByRole('alertdialog').textContent).toContain('What is translated is in the file')
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Stop it' }))
    await waitFor(() => expect(server.to('POST /api/runs/a/control')).toHaveLength(1))
  })
})

describe('a translation that is over', () => {
  const put = (state: 'done' | 'stopped' | 'failed' | 'lost', events: Array<Record<string, unknown>>, files = [{ id: 'f1', name: 'woo-tr.po' }]) =>
    server.put({ id: 'a', kind: 'translate', state, endedAt: T, files }, events)

  it('has its result: the numbers, what is to be checked, and the file', async () => {
    put('done', ended({ skipped: 0, fromTmFuzzy: 3 }))
    server.results.set('a', [fileInfo('woo-tr.po', 'f1')])
    await open('/translate/a')
    await says('The translation is finished')
    // The memory's fuzzy ones are among them.
    expect(tiles()).toEqual({ translated: '75', fuzzy: '15', 'from memory': '20' })
    expect(text()).toContain('15 strings are fuzzy, for you to check')
    await waitFor(() => button('Download'))
  })

  it('says how many the memory left empty, when nothing else was asked', async () => {
    put('done', [...START, { type: 'done', summary: { ...SUMMARY, translated: 0, fuzzy: 0, skipped: 0, untranslated: 100 } }])
    await open('/translate/a')
    await says('100 strings are not translated, as the memory has nothing for them')
    expect(text()).toContain('The translations are in the file below')
  })

  it.each([
    ['the memory has none of them', { untranslated: 120, skipped: 0 }, 'The translation memory has none of these strings'],
    ['every batch failed', { skipped: 120 }, 'None of the strings could be translated'],
  ])('says that nothing was translated when %s', async (_why, patch, words) => {
    put('done', [...START.slice(0, 3), { type: 'done', summary: { ...SUMMARY, fromTm: 0, translated: 0, fuzzy: 0, ...patch } }])
    await open('/translate/a')
    await says('Nothing was translated')
    expect(text()).toContain(words)
    expect(text()).not.toContain('The translations are in the file below')
    expect(text()).not.toContain('The translation is finished')
  })

  it.each(['stopped', 'failed'] as const)('that %s before it had translated anything does not send the person to the file', async (state) => {
    put(state, [...START.slice(0, 3), { type: 'exit', code: 1 }])
    await open('/translate/a')
    await says('Nothing was translated before that')
    expect(text()).not.toContain('What was translated is in the file')
  })

  it('that gave up after failed batches is a failure, and says why', async () => {
    put('failed', ended({ failed: '3 batches failed in a row: You are out of quota.' }))
    await open('/translate/a')
    await says('The translation failed')
    expect(text()).toContain('3 batches failed in a row: You are out of quota.')
    expect(text()).not.toContain('It gave no reason')
  })

  // The person ended it in the moment in which it gave up.
  it('that gave up is not finished, also when it counts as stopped', async () => {
    put('stopped', ended({ failed: '3 batches failed in a row: You are out of quota.' }))
    await open('/translate/a')
    await says('The translation was stopped')
    expect(text()).not.toContain('The translation is finished')
    expect(within(main()).getByRole('link', { name: 'Go on with it' }).getAttribute('href')).toBe('/translate?file=f1')
  })

  it('that used up the quota is a failure that goes on from there, and a stop is the person\'s', async () => {
    put('failed', ended({ failed: 'The quota of DeepL is used' }))
    await open('/translate/a')
    await says('The translation failed')
    expect(text()).toContain('The quota of DeepL is used')
    expect(text()).toContain('What was translated is in the file')
    expect(within(main()).getByRole('link', { name: 'Try it again' }).getAttribute('href')).toBe('/translate?file=f1')
    cleanup()
    put('stopped', [...GOING, { type: 'stopping', at: T }, { type: 'done', summary: { ...SUMMARY, stopped: 'stopped before batch 4' } }])
    await open('/translate/a')
    await says('The translation was stopped')
    expect(text()).not.toContain('stopped before batch 4')
  })

  // The agent is signed out, or out of quota.
  it('that the agent refused is a failure, with its reason', async () => {
    put('failed', [...START, { type: 'error', message: 'Claude is not signed in.' }, { type: 'exit', code: 1 }])
    await open('/translate/a')
    await says('The translation failed')
    expect(text()).toContain('Claude is not signed in.')
    expect(text()).toContain('What was translated is in the file')
    expect(within(main()).getByRole('link', { name: 'Try it again' })).toBeDefined()
  })

  it('that leaves out a rule names no command with it', async () => {
    put('done', ended({ skippedRules: ['a slow rule. Edit it with: polyglots rules edit tr'] }))
    await open('/translate/a')
    await says('was left out: a slow rule.')
    expect(text()).not.toContain('polyglots rules')
  })

  it('that broke off, with its file gone, offers no other try', async () => {
    put('lost', GOING, [])
    await open('/translate/a')
    await says('The translation broke off')
    expect(text()).toContain('woo-tr.po is not in your folder any more')
    expect(within(main()).queryByRole('link', { name: 'Go on with it' })).toBeNull()
  })

  it('of another kind is not shown as one', async () => {
    server.put({ id: 'r', kind: 'review' })
    await open('/translate/r')
    await says('There is no such translation')
  })
})
