// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useKey } from '../../../web/lib/keys.js'
import { Dialog, Embedded } from '../../../web/ui/index.js'

// happy-dom would go and fetch the document.
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(HTMLIFrameElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLIFrameElement, value) { this.dataset.src = value })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const frame = () => screen.getByTitle('Statistics') as HTMLIFrameElement
const says = (data: unknown, from: { source?: unknown; origin?: string } = {}) =>
  act(() => void window.dispatchEvent(Object.assign(new Event('message'), { data, source: frame().contentWindow, origin: location.origin, ...from })))
const isWaiting = () => screen.queryByRole('progressbar', { name: 'Loading: Statistics' }) !== null

it('says that it loads until the document is there, and is as high as that', () => {
  render(<Embedded name="stats" title="Statistics" />)
  expect(frame().getAttribute('src')).toBe('/embed/stats/')
  expect(isWaiting()).toBe(true)
  says({ polyglots: 'height', height: 640 })
  expect([isWaiting(), frame().style.blockSize]).toEqual([false, '640px'])
  says({ polyglots: 'height', height: 200 })
  expect(frame().style.blockSize).toBe('200px')
})

it('listens to its own document alone, and to nothing that is no message of one', () => {
  render(<Embedded name="stats" title="Statistics" />)
  says({ polyglots: 'height', height: 640 }, { source: window })
  says({ polyglots: 'height', height: 640 }, { origin: 'https://example.org' })
  for (const data of [null, 'height', { height: 640 }, { polyglots: 'height', height: '640' }, { polyglots: 'height', height: Infinity }]) says(data)
  expect(isWaiting()).toBe(true)
})

it('says that the document cannot be shown, with a way to try again', () => {
  render(<Embedded name="stats" title="Statistics" />)
  fireEvent.load(frame())
  act(() => vi.advanceTimersByTime(500))
  expect(isWaiting()).toBe(true)
  act(() => vi.advanceTimersByTime(5000))
  expect(screen.getByText(/could not be loaded/)).toBeDefined()
  expect(isWaiting()).toBe(false)
  const before = frame()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(isWaiting()).toBe(true)
  // Another frame, which asks again.
  expect(frame()).not.toBe(before)
  says({ polyglots: 'height', height: 10 })
  fireEvent.load(frame())
  act(() => vi.advanceTimersByTime(60_000))
  expect(screen.queryByText(/could not be loaded/)).toBeNull()
})

it('takes the keys that are pressed in the document, but not over a dialog', () => {
  const go = vi.fn()
  function Page({ isAsking }: { isAsking: boolean }) {
    useKey('r', go, { label: 'Review' })
    return <><Embedded name="stats" title="Statistics" /><Dialog title="Sure?" isOpen={isAsking} onClose={() => {}}>x</Dialog></>
  }
  const { rerender } = render(<Page isAsking={false} />)
  says({ polyglots: 'key', key: 'r' })
  says({ polyglots: 'key', key: 'z' })
  says({ polyglots: 'key', key: 'r' }, { origin: 'https://example.org' })
  expect(go).toHaveBeenCalledTimes(1)
  rerender(<Page isAsking />)
  act(() => void window.dispatchEvent(Object.assign(new Event('message'), { data: { polyglots: 'key', key: 'r' }, source: document.querySelector('iframe')!.contentWindow, origin: location.origin })))
  expect(go).toHaveBeenCalledTimes(1)
})
