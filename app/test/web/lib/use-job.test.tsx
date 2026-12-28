// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { session, TOKEN_KEY } from '../../../web/lib/session.js'
import { useJob } from '../../../web/lib/use-job.js'
import { fakeRuns, type FakeRuns } from '../fake-runs.js'

let server: FakeRuns

beforeEach(async () => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
  await session.start()
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.unstubAllGlobals()
})

const step = (n: number) => ({ type: 'batch-start', index: n })
const seqs = (events: ReadonlyArray<{ seq: number }> | undefined) => events?.map((e) => e.seq)
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i)

it('has every event of a run before it shows any, however many pages they come in', async () => {
  server.pageSize = 2
  server.answersAfterMs = 20
  server.put({ id: 'a' }, [step(0), step(1), step(2), step(3), step(4)])
  const seen: unknown[] = []
  const { result } = renderHook(() => {
    const job = useJob('a')
    seen.push(seqs(job.data?.events))
    return job
  })
  await waitFor(() => expect(result.current.data).toBeDefined())
  expect(seqs(result.current.data!.events)).toEqual(upTo(5))
  expect(seen.filter((s) => s !== undefined && (s as number[]).length < 5)).toEqual([])
})

it('goes on with what comes, each event once', async () => {
  server.put({ id: 'a' }, [step(0)])
  const { result } = renderHook(() => useJob('a'))
  await waitFor(() => expect(result.current.data).toBeDefined())
  await waitFor(() => expect(server.streams()).toBe(1))
  await act(async () => server.emit('a', step(1)))
  // The notice makes the page ask, and the answer can have an event that the
  // stream brings as well.
  await act(async () => {
    server.change('a', { state: 'paused' })
    server.emit('a', step(2))
  })
  await waitFor(() => expect(result.current.data!.job.state).toBe('paused'))
  await waitFor(() => expect(seqs(result.current.data!.events)).toEqual([0, 1, 2]))
})

it('follows no run that has ended', async () => {
  server.put({ id: 'a', state: 'done', endedAt: 5 }, [step(0)])
  const { result } = renderHook(() => useJob('a'))
  await waitFor(() => expect(result.current.data).toBeDefined())
  await waitFor(() => expect(server.streams()).toBe(1))
  await act(async () => server.emit('a', step(1)))
  expect(seqs(result.current.data!.events)).toEqual([0])
})

it('says why there is none, and asks again when it is told to', async () => {
  const { result } = renderHook(() => useJob('a'))
  await waitFor(() => expect(result.current.error).toMatchObject({ status: 404, message: 'No such run.' }))
  expect(result.current.data).toBeUndefined()
  server.put({ id: 'a' }, [step(0)])
  act(() => result.current.reload())
  await waitFor(() => expect(result.current.data?.job.id).toBe('a'))
  expect(result.current.error).toBeUndefined()
})

it('keeps what it has while a later question fails', async () => {
  server.put({ id: 'a' }, [step(0)])
  const { result } = renderHook(() => useJob('a'))
  await waitFor(() => expect(server.streams()).toBe(1))
  server.refuse('GET /api/runs/a', 500, 'Broken.')
  await act(async () => server.tell('jobs'))
  await waitFor(() => expect(result.current.error?.message).toBe('Broken.'))
  expect(seqs(result.current.data!.events)).toEqual([0])
  server.allow('GET /api/runs/a')
  act(() => result.current.reload())
  await waitFor(() => expect(result.current.error).toBeUndefined())
})

it('shows nothing of one run under the name of another', async () => {
  server.put({ id: 'a' }, [step(0)])
  server.put({ id: 'b' }, [step(0), step(1)])
  const { result, rerender } = renderHook(({ id }) => useJob(id), { initialProps: { id: 'a' } })
  await waitFor(() => expect(result.current.data?.job.id).toBe('a'))
  rerender({ id: 'b' })
  expect(result.current.data).toBeUndefined()
  await waitFor(() => expect(result.current.data?.events).toHaveLength(2))
  await act(async () => server.emit('a', step(1)))
  expect(result.current.data!.job.id).toBe('b')
  expect(result.current.data!.events).toHaveLength(2)
})
