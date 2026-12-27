// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyStoredTheme, setTheme, THEME_KEY, useTheme } from '../../../web/lib/theme.js'
import { otherTabStores } from '../helpers.js'

beforeEach(() => {
  localStorage.clear()
  applyStoredTheme()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const shown = () => document.documentElement.dataset.theme

it('follows the system until the person chooses', () => {
  expect(shown()).toBe('auto')
})

it('puts the choice on the document and keeps it for the next time', () => {
  setTheme('dark')
  expect([shown(), localStorage.getItem(THEME_KEY), THEME_KEY]).toEqual(['dark', 'dark', 'polyglots-theme'])
  document.documentElement.dataset.theme = ''
  applyStoredTheme()
  expect(shown()).toBe('dark')
})

it('takes a stored word it does not know as no choice', () => {
  localStorage.setItem(THEME_KEY, 'sepia')
  applyStoredTheme()
  expect(shown()).toBe('auto')
})

it('is the same in every window', () => {
  const { result } = renderHook(useTheme)
  act(() => otherTabStores(THEME_KEY, 'light'))
  expect([result.current, shown()]).toEqual(['light', 'light'])
  act(() => setTheme('dark'))
  expect(result.current).toBe('dark')
})

it('works in a browser that stores nothing', () => {
  const denied = () => { throw new DOMException('denied', 'SecurityError') }
  vi.stubGlobal('localStorage', { getItem: denied, setItem: denied })
  applyStoredTheme()
  expect(shown()).toBe('auto')
  setTheme('dark')
  expect(shown()).toBe('dark')
})
