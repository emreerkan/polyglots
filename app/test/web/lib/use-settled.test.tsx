// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useSettled } from '../../../web/lib/use-settled.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('has the value at first, and the next one once it has stayed for the time', () => {
  const { result, rerender } = renderHook(({ value }) => useSettled(value, 300), { initialProps: { value: 'a' } })
  expect(result.current).toBe('a')
  rerender({ value: 'ab' })
  act(() => vi.advanceTimersByTime(299))
  rerender({ value: 'abc' })
  act(() => vi.advanceTimersByTime(299))
  expect(result.current).toBe('a')
  act(() => vi.advanceTimersByTime(1))
  expect(result.current).toBe('abc')
})
