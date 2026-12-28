// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useNow } from '../../../web/lib/use-now.js'

const T = 1_798_000_000_000
beforeEach(() => vi.useFakeTimers({ now: T }))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('goes on each second, and says the time and not how often it was asked', () => {
  const { result } = renderHook(() => useNow(true))
  expect(result.current).toBe(T)
  act(() => vi.advanceTimersByTime(3000))
  expect(result.current).toBe(T + 3000)
  // A window in the background is asked far less often.
  vi.setSystemTime(T + 600_000)
  act(() => vi.advanceTimersByTime(1000))
  expect(result.current).toBe(T + 601_000)
})

it('stands still while nothing goes on, and leaves no timer', () => {
  const { result, rerender, unmount } = renderHook(({ isGoing }) => useNow(isGoing), { initialProps: { isGoing: false } })
  expect(vi.getTimerCount()).toBe(0)
  vi.setSystemTime(T + 9000)
  rerender({ isGoing: true })
  expect(result.current).toBe(T + 9000)
  expect(vi.getTimerCount()).toBe(1)
  unmount()
  expect(vi.getTimerCount()).toBe(0)
})
