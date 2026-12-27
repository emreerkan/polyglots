// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SignInRequest } from '../../../src/serve/api-types.js'
import { App } from '../../../web/app/App.js'
import { session, TOKEN_KEY } from '../../../web/lib/session.js'
import { json, openStream, serve, type Asked } from '../helpers.js'

const one: SignInRequest = { key: 'aaaaaaaaaaaaaaaa', number: '482913', agent: 'Chrome on macOS', at: 1 }
const two: SignInRequest = { key: 'bbbbbbbbbbbbbbbb', number: '000517', agent: 'Safari on macOS', at: 2 }

let asked: Asked[]
let requests: SignInRequest[]
let stream: ReturnType<typeof openStream>
let answer: () => Response

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  history.replaceState(null, '', '/')
  requests = []
  answer = () => new Response(null, { status: 204 })
  asked = serve(({ path, method, signal }) => {
    if (path.startsWith('/api/events')) return (stream = openStream(signal)).response
    if (path === '/api/session') return json({ token: 'T1' })
    if (path === '/api/session/requests') return json({ requests })
    if (method === 'POST') return answer()
    return json({ message: 'no' }, 500)
  })
})
afterEach(() => {
  cleanup()
  session.end()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
// In two steps: what an answer starts, React begins at the end of the first.
const settle = async () => {
  await pass(20)
  await pass(20)
}
async function open(address = '/') {
  if (address === '/') localStorage.setItem(TOKEN_KEY, 'T1')
  history.replaceState(null, '', address)
  await session.start()
  render(<App />)
  await settle()
}
const change = async (now: SignInRequest[]) => {
  requests = now
  stream.send({ changed: 'session' })
  await settle()
}
// By its name: a toast about a failure has the same role.
const dialog = () => screen.queryByRole('alertdialog', { name: 'A polyglots window asks to sign in' })
// Until its Allow works.
const READ_MS = 700
const press = async (name: string) => {
  fireEvent.click(within(dialog()!).getByRole('button', { name }))
  await settle()
}
const answers = () => asked.filter((a) => a.path.startsWith('/api/session/requests/')).map((a) => `${a.method} ${a.path}`)

describe('a window that asks to be signed in', () => {
  it('is asked about when the server says that there is one, with its number and its browser', async () => {
    await open()
    expect(dialog()).toBeNull()
    await change([one])
    const text = dialog()!.textContent
    for (const words of ['482 913', 'Chrome on macOS', 'Allow only if one of your own polyglots windows shows this number.']) expect(text).toContain(words)
    // Neither is an answer.
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(dialog()).not.toBeNull()
    expect(answers()).toEqual([])
  })

  it('is asked about at the start too', async () => {
    requests = [one]
    await open()
    expect(dialog()!.textContent).toContain('482 913')
  })

  it.each([['Allow', 'allow'], ["Don't allow", 'deny'], ['Close', 'deny']])('is answered with "%s"', async (name, word) => {
    await open()
    await change([one])
    if (name === 'Allow') await pass(READ_MS)
    await press(name)
    expect(answers()).toEqual([`POST /api/session/requests/${one.key}/${word}`])
    expect(dialog()).toBeNull()
  })

  // A second press of a double click must not answer a question nobody read.
  it('waits its turn, and comes a moment after the one before', async () => {
    await open()
    await change([one, two])
    expect(dialog()!.textContent).toContain('482 913')
    await pass(READ_MS)
    await press('Allow')
    expect(dialog()).toBeNull()
    await change([two])
    await pass(300)
    expect(dialog()).toBeNull()
    await pass(700)
    expect(dialog()!.textContent).toContain('000 517')
    await press("Don't allow")
    expect(answers()).toEqual([`POST /api/session/requests/${one.key}/allow`, `POST /api/session/requests/${two.key}/deny`])
  })

  // Whoever asks chooses the moment, and can do it again and again until the
  // question comes up under a click.
  it('is not allowed by a click or a key that was meant for the page', async () => {
    await open()
    await change([one])
    const allow = within(dialog()!).getByRole('button', { name: 'Allow' })
    // React Aria moves the focus with the next frame.
    await pass(30)
    expect(document.activeElement).toBe(dialog())
    for (const on of [document.activeElement!, allow]) {
      for (const key of ['Enter', ' ']) {
        fireEvent.keyDown(on, { key })
        fireEvent.keyUp(on, { key })
      }
    }
    await press('Allow')
    await pass(450)
    await press('Allow')
    expect(answers()).toEqual([])
    expect(dialog()).not.toBeNull()
    expect(document.activeElement).not.toBe(allow)
    await pass(200)
    await press('Allow')
    expect(answers()).toEqual([`POST /api/session/requests/${one.key}/allow`])
  })

  it('does not hand its question over to the next one when it goes by itself', async () => {
    await open()
    await change([one, two])
    await pass(READ_MS)
    const allow = within(dialog()!).getByRole('button', { name: 'Allow' })
    await change([two])
    expect(dialog()).toBeNull()
    fireEvent.click(allow)
    await pass(700)
    expect(dialog()!.textContent).toContain('000 517')
    expect(dialog()!.textContent).not.toContain('482 913')
    await press('Allow')
    expect(answers()).toEqual([])
    await pass(READ_MS)
    await press('Allow')
    expect(answers()).toEqual([`POST /api/session/requests/${two.key}/allow`])
  })

  it('is asked about no more when it is gone', async () => {
    await open()
    await change([one])
    await change([])
    expect(dialog()).toBeNull()
  })

  it('stays when the answer did not arrive, and says so', async () => {
    await open()
    await change([one])
    await pass(READ_MS)
    answer = () => json({ message: 'It broke.' }, 500)
    await press('Allow')
    expect(document.body.textContent).toContain('It broke.')
    await pass(1000)
    expect(dialog()!.textContent).toContain('482 913')
    // Gone by now: there is nothing to ask again.
    await pass(READ_MS)
    answer = () => json({ message: 'It is too old.' }, 404)
    await press('Allow')
    await pass(1000)
    expect(document.body.textContent).toContain('It is too old.')
    expect(dialog()).toBeNull()
  })
})

describe('in a page that has just signed in', () => {
  // The window that asked is likely in this browser, and has the token now.
  it('is not asked about at once, and not at all when it takes its request back', async () => {
    requests = [one]
    await open('/auth?code=once')
    await pass(1700)
    expect(dialog()).toBeNull()
    await change([])
    await pass(5000)
    expect(dialog()).toBeNull()
  })

  it('is asked about after two seconds', async () => {
    requests = [one]
    await open('/auth?code=once')
    await pass(1900)
    expect(dialog()).toBeNull()
    await pass(100)
    expect(dialog()!.textContent).toContain('482 913')
  })
})
