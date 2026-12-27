// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { session, TOKEN_KEY } from '../../../web/lib/session.js'
import { useApi } from '../../../web/lib/use-api.js'
import { json, openStream, serve, type Asked } from '../helpers.js'

let stream: ReturnType<typeof openStream>

/** Answers the event stream, and everything else with the function. */
const serveWith = (answer: (asked: Asked) => Response | Promise<Response>) =>
  serve((asked) => (asked.path.startsWith('/api/events') ? (stream = openStream(asked.signal)).response : answer(asked)))
const questions = (asked: Asked[]) => asked.filter((a) => !a.path.startsWith('/api/events')).map((a) => a.path)

beforeEach(async () => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  await session.start()
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('asks, and has the answer or the error', async () => {
  serveWith(({ path }) => (path === '/api/a' ? json({ n: 1 }) : json({ message: 'No such thing.' }, 404)))
  const { result, rerender } = renderHook(({ path }) => useApi<{ n: number }>(path), { initialProps: { path: '/api/a' } })
  expect(result.current).toMatchObject({ data: undefined, error: undefined })
  await waitFor(() => expect(result.current.data).toEqual({ n: 1 }))
  rerender({ path: '/api/b' })
  // The answer to another question is not an answer to this one.
  expect(result.current.data).toBeUndefined()
  await waitFor(() => expect(result.current.error).toMatchObject({ status: 404, message: 'No such thing.' }))
})

it('asks again when the server says that it changed, and keeps the old answer until then', async () => {
  let n = 0
  const asked = serveWith(() => json({ n: ++n }))
  const { result } = renderHook(() => useApi<{ n: number }>('/api/a', { on: ['jobs'] }))
  await waitFor(() => expect(result.current.data).toBeDefined())
  const before = questions(asked).length
  const had = result.current.data!.n
  await act(async () => stream.send({ changed: 'settings' }))
  expect(questions(asked)).toHaveLength(before)
  await act(async () => stream.send({ changed: 'jobs' }))
  await waitFor(() => expect(result.current.data!.n).toBeGreaterThan(had))
})

// The question waits for the stream, since a change between the two would be
// told to nobody.
it('asks once at the start, and once more for another screen on the same stream', async () => {
  const asked = serveWith(() => json(1))
  const first = renderHook(() => useApi('/api/a', { on: ['jobs', 'setup'] }))
  await waitFor(() => expect(first.result.current.data).toBe(1))
  const second = renderHook(() => useApi('/api/b', { on: ['jobs'] }))
  await waitFor(() => expect(second.result.current.data).toBe(1))
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(questions(asked)).toEqual(['/api/a', '/api/b'])
})

it('asks without the stream when that does not come', async () => {
  vi.useFakeTimers()
  const asked = serve(({ path }) => (path.startsWith('/api/events') ? new Promise<Response>(() => {}) : json(1)))
  const { result } = renderHook(() => useApi('/api/a', { on: ['jobs'] }))
  await act(() => vi.advanceTimersByTimeAsync(1500))
  expect([result.current.data, questions(asked)]).toEqual([1, ['/api/a']])
  vi.useRealTimers()
})

it('takes the newest answer, whichever comes last', async () => {
  const waiting: Array<(answer: Response) => void> = []
  serveWith(() => new Promise((resolve) => waiting.push(resolve)))
  const { result } = renderHook(() => useApi<string>('/api/a'))
  await waitFor(() => expect(waiting).toHaveLength(1))
  act(() => result.current.reload())
  await waitFor(() => expect(waiting).toHaveLength(2))
  await act(async () => waiting[1]!(json('new')))
  await act(async () => waiting[0]!(json('old')))
  await waitFor(() => expect(result.current.data).toBe('new'))
})

it('ends the request, and hears nothing more, when the screen is left', async () => {
  let signal: AbortSignal | undefined
  serveWith((asked) => new Promise(() => (signal = asked.signal)))
  const { unmount } = renderHook(() => useApi('/api/a', { on: ['jobs'] }))
  await waitFor(() => expect(signal).toBeDefined())
  unmount()
  expect(signal!.aborted).toBe(true)
  await waitFor(() => expect(stream.closed()).toBe(true))
})
