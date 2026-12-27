// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ApiError } from '../../../web/lib/api.js'
import { useAction } from '../../../web/lib/use-action.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** Work that ends when the test says so. */
function held() {
  let end!: () => void
  let fail!: (why: unknown) => void
  const work = vi.fn((_: string) => new Promise<void>((resolve, reject) => ((end = resolve), (fail = reject))))
  return { work, end: () => end(), fail: (why: unknown) => fail(why) }
}

it('does its work once, however often it is pressed before it is done', async () => {
  const { work, end } = held()
  const { result } = renderHook(() => useAction(work))
  let presses!: Promise<boolean[]>
  // Before the first drawing, when nothing on the page can be pending yet.
  act(() => void (presses = Promise.all([result.current.run('a'), result.current.run('b')])))
  expect(result.current.isPending).toBe(true)
  await act(async () => end())
  expect(await presses).toEqual([true, true])
  expect(work.mock.calls).toEqual([['a']])
  expect(result.current).toMatchObject({ isPending: false, problem: undefined })
  act(() => void result.current.run('c'))
  expect(work).toHaveBeenCalledTimes(2)
})

it("says what the server refused, in the server's words, until the next try", async () => {
  const { work, fail } = held()
  const { result } = renderHook(() => useAction(work))
  let press!: Promise<boolean>
  act(() => void (press = result.current.run('a')))
  await act(async () => fail(new ApiError(409, 'A run already works on a.po.')))
  expect(await press).toBe(false)
  expect(result.current).toMatchObject({ isPending: false, problem: 'A run already works on a.po.' })
  act(() => void result.current.run('a'))
  expect(result.current.problem).toBeUndefined()
})

it('does not show a mistake of the page as if the server had said it', async () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const mistake = new TypeError('cannot read x of undefined')
  const { result } = renderHook(() => useAction(async () => Promise.reject(mistake)))
  await act(async () => void (await result.current.run()))
  expect(result.current.problem).toMatch(/mistake in polyglots/)
  expect(result.current.problem).not.toContain('undefined')
  expect(report.mock.calls).toEqual([[mistake]])
})

it('takes work that throws at once like work that fails later', async () => {
  const { result } = renderHook(() => useAction(() => { throw new ApiError(400, 'No.') }))
  await act(async () => void (await result.current.run()))
  expect(result.current).toMatchObject({ isPending: false, problem: 'No.' })
})

it('changes nothing on a page that was left, and still says how it went', async () => {
  const { work, fail } = held()
  let drawn = 0
  const { result, unmount } = renderHook(() => (drawn++, useAction(work)))
  let press!: Promise<boolean>
  act(() => void (press = result.current.run('a')))
  unmount()
  const before = drawn
  fail(new ApiError(500, 'It did not work.'))
  expect(await press).toBe(false)
  expect(drawn).toBe(before)
  expect(result.current.problem).toBeUndefined()
})

it('does the work of the latest drawing, and stays the same function', async () => {
  const seen: number[] = []
  const { result, rerender } = renderHook(({ n }) => useAction(async () => void seen.push(n)), { initialProps: { n: 1 } })
  const { run } = result.current
  rerender({ n: 2 })
  await act(async () => void (await run()))
  expect([seen, result.current.run === run]).toEqual([[2], true])
})
