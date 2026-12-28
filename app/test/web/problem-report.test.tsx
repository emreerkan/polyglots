// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReportPreview, ReportStatus } from '../../src/serve/api-types.js'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { fakeRuns, type FakeRuns } from './fake-runs.js'
import { json } from './helpers.js'
import { COMMAND } from './command-words.js'

// The question after a run with a problem, on the screens that have one. What
// the server refuses and keeps is in test/serve/api/reports.test.ts.

let server: FakeRuns
let status: ReportStatus
let texts: string[]
/** The contact lines of the reports that were made, by their ids. */
let made: Array<{ contact?: string; from?: string }>

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
  status = { state: 'open', contact: 'reviewer' }
  texts = ['{}', '<img src=x onerror=alert(1)>\n{"t":1}']
  made = []
  server.on('GET /api/runs/:id/report', () => status)
  server.on('POST /api/runs/:id/report/preview', ({ sent }) => {
    made.push(sent as { contact?: string })
    return { id: `p${made.length}`, bytes: 2400, limit: 1_000_000, cut: [], parts: [{ name: 'versions and settings', bytes: 2 }, { name: 'x-run7.jsonl', bytes: 1200 }] } satisfies ReportPreview
  })
  server.on('GET /api/runs/:id/report/preview/:preview/:part', ({ params }) => ({ name: `part ${params.part} of ${params.preview}`, text: texts[Number(params.part)]! }))
  server.on('POST /api/runs/:id/report/send', () => (status = { state: 'sent', id: 'r1', cut: [] }))
  server.on('POST /api/runs/:id/report/decline', () => (status = { state: 'declined' }))
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(kind: 'review' | 'translate' | 'fetch' = 'review', patch = {}) {
  server.put({ id: 'a', kind, state: 'failed', endedAt: 1_798_000_100_000, runIds: [7], ...patch }, [{ type: 'error', message: 'Claude did not answer.' }])
  history.replaceState(null, '', `/${kind}/a`)
  await session.start()
  render(<App />)
  await act(async () => {})
}
const main = () => screen.getByRole('main')
const text = () => main().textContent!.replace(/\s+/g, ' ')
const says = (words: string) => waitFor(() => expect(text()).toContain(words))
const button = (name: string) => within(main()).getByRole('button', { name })
const contact = () => screen.getByRole('textbox', { name: 'How can the maintainer reach you?' }) as HTMLInputElement
const bodies = (route: string) => server.to(route).map(({ body }) => JSON.parse(String(body)) as unknown)
const SEND = 'POST /api/runs/a/report/send'
const PREVIEW = 'POST /api/runs/a/report/preview'

describe('the question', () => {
  it.each(['review', 'translate', 'fetch'] as const)('stands under the reason after a %s, and sends nothing by itself', async (kind) => {
    await open(kind)
    await says('Report this problem?')
    expect(text().indexOf('Claude did not answer.')).toBeLessThan(text().indexOf('Report this problem?'))
    expect(text()).toContain('Nothing is sent before you press Send.')
    expect(contact().value).toBe('reviewer')
    expect(server.asked.filter(({ method, path }) => method === 'POST' && path.includes('/report'))).toEqual([])
    expect(text()).not.toMatch(COMMAND)
  })

  it('is not asked of a run that goes on, nor of one that wrote no record', async () => {
    server.put({ id: 'a', runIds: [7] })
    history.replaceState(null, '', '/review/a')
    await session.start()
    render(<App />)
    await act(async () => {})
    expect(server.to('GET /api/runs/a/report')).toEqual([])
    cleanup()
    await open('review', { runIds: [] })
    expect(server.to('GET /api/runs/a/report')).toEqual([])
  })

  it.each(['none', 'declined'] as const)('is not there when the server says %s', async (state) => {
    status = { state }
    await open()
    await waitFor(() => expect(server.to('GET /api/runs/a/report')).toHaveLength(1))
    expect(text()).not.toContain('Report this problem?')
  })

  it('goes away with "Don’t send", in every window', async () => {
    await open()
    await says('Report this problem?')
    fireEvent.click(button('Don’t send'))
    await waitFor(() => expect(text()).not.toContain('Report this problem?'))
    expect(server.to(SEND)).toEqual([])
    expect(server.to(PREVIEW)).toEqual([])
    cleanup()
    status = { state: 'open', contact: '' }
    await open()
    await says('Report this problem?')
    status = { state: 'declined' }
    act(() => server.tell('jobs'))
    await waitFor(() => expect(text()).not.toContain('Report this problem?'))
  })
})

describe('"See what is sent"', () => {
  it('has every part with its size, and the text of each as text', async () => {
    await open()
    await says('Report this problem?')
    fireEvent.click(button('See what is sent'))
    const dialog = await screen.findByRole('dialog', { name: 'What is sent' })
    expect(dialog.textContent).toContain('3 kB when it is compressed. A report can have 1 MB.')
    expect(within(dialog).getAllByRole('row').slice(1).map((row) => row.textContent)).toEqual(['versions and settings2 bytes', 'x-run7.jsonl2 kB'])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Read x-run7.jsonl' }))
    const field = (await screen.findByRole('textbox', { name: 'part 1 of p1' })) as HTMLTextAreaElement
    expect(field.value).toBe(texts[1])
    expect(field.readOnly).toBe(true)
    expect(document.querySelector('img')).toBeNull()
    expect(server.to(SEND)).toEqual([])
  })

  it('says what was shortened', async () => {
    server.on('POST /api/runs/:id/report/preview', () => ({ id: 'p1', bytes: 999_000, limit: 1_000_000, cut: ['x/a.txt'], parts: [] }))
    await open()
    await says('Report this problem?')
    fireEvent.click(button('See what is sent'))
    expect((await screen.findByRole('dialog')).textContent).toContain('Shortened to fit the size limit: x/a.txt')
  })

  it('is what goes out, and with another contact line it is made of the same', async () => {
    await open()
    await says('Report this problem?')
    fireEvent.click(button('See what is sent'))
    fireEvent.click(within(await screen.findByRole('dialog')).getAllByRole('button', { name: 'Close' }).at(-1)!)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.change(contact(), { target: { value: 'slack: me' } })
    fireEvent.click(button('See what is sent'))
    fireEvent.click(within(await screen.findByRole('dialog')).getAllByRole('button', { name: 'Close' }).at(-1)!)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(button('Send'))
    await says('The report is sent')
    expect(made).toEqual([{ contact: 'reviewer' }, { contact: 'slack: me', from: 'p1' }])
    expect(bodies(SEND)).toEqual([{ preview: 'p2' }])
  })
})

describe('"Send"', () => {
  it('has the line as it was typed last, though another was looked at', async () => {
    await open()
    await says('Report this problem?')
    fireEvent.click(button('See what is sent'))
    fireEvent.click(within(await screen.findByRole('dialog')).getAllByRole('button', { name: 'Close' }).at(-1)!)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.change(contact(), { target: { value: '' } })
    fireEvent.click(button('Send'))
    await says('The report is sent')
    expect(made.at(-1)).toEqual({ contact: '', from: 'p1' })
    expect(bodies(SEND)).toEqual([{ preview: 'p2' }])
  })

  it('sends the line that stands there, once, and says the number', async () => {
    await open()
    await says('Report this problem?')
    server.answersAfterMs = 20
    fireEvent.change(contact(), { target: { value: '' } })
    for (let i = 0; i < 3; i++) fireEvent.click(button('Send'))
    await says('The maintainer has it under r1.')
    expect(made).toEqual([{ contact: '' }])
    expect(bodies(SEND)).toEqual([{ preview: 'p1' }])
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
  })

  it('refuses a line that is too long, before it is asked', async () => {
    await open()
    await says('Report this problem?')
    fireEvent.change(contact(), { target: { value: 'x'.repeat(201) } })
    await says('At most 200 characters.')
    expect((button('Send') as HTMLButtonElement).disabled).toBe(true)
  })

  it('says why not, where it is saved, and shows the folder', async () => {
    server.on('POST /api/runs/:id/report/send', () => (status = { state: 'kept', message: 'could not reach ada.tools', file: 'report-x-run7.json.gz', cut: ['x/a.txt'] }))
    server.on('POST /api/runs/:id/report/reveal', () => ({ opened: false }))
    await open()
    await says('Report this problem?')
    fireEvent.click(button('Send'))
    await says('The reason: could not reach ada.tools.')
    expect(text()).toContain('report-x-run7.json.gz')
    expect(text()).toContain('Shortened to fit the size limit: x/a.txt')
    expect(text()).not.toMatch(COMMAND)
    fireEvent.click(button('Show in folder'))
    await waitFor(() => expect(document.body.textContent).toContain('The folder could not be opened on this computer.'))
  })

  // The server goes on without the page, so what is asked next is how it
  // stands, and never once more to send.
  it('that has no answer asks how it stands', async () => {
    server.on('POST /api/runs/:id/report/send', () => {
      status = { state: 'sending' }
      throw new TypeError('connection lost')
    })
    await open()
    await says('Report this problem?')
    fireEvent.click(button('Send'))
    await says('Sending the report')
    status = { state: 'sent', id: 'r1', cut: [] }
    act(() => server.tell('jobs'))
    await says('The maintainer has it under r1.')
    expect(server.to(SEND)).toHaveLength(1)
  })

  it('makes the report anew when the server holds it no more', async () => {
    let isGone = true
    server.on('POST /api/runs/:id/report/send', () => (isGone ? json({ message: 'polyglots does not hold this report any more.' }, 410) : (status = { state: 'sent', id: 'r1', cut: [] })))
    await open()
    await says('Report this problem?')
    fireEvent.click(button('Send'))
    await says('polyglots does not hold this report any more.')
    isGone = false
    fireEvent.click(button('Send'))
    await says('The report is sent')
    expect(made).toEqual([{ contact: 'reviewer' }, { contact: 'reviewer' }])
  })

  it('says that nothing went out when somebody else has said no', async () => {
    server.on('POST /api/runs/:id/report/send', () => (status = { state: 'declined' }))
    await open()
    await says('Report this problem?')
    fireEvent.click(button('Send'))
    await waitFor(() => expect(document.body.textContent).toContain('Nothing was sent. The question was answered in another window'))
  })
})

it('a window that is opened later shows how it stands', async () => {
  status = { state: 'unknown' }
  await open()
  await says('The report may not have arrived')
  cleanup()
  status = { state: 'lost', message: 'no', cut: [] }
  await open()
  await says('It could not be saved either.')
})

it('a sending whose server is gone is asked after until it is known', async () => {
  status = { state: 'sending' }
  await open()
  await says('Sending the report')
  status = { state: 'unknown' }
  await waitFor(() => expect(text()).toContain('The report may not have arrived'), { timeout: 5000 })
})
