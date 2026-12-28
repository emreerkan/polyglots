// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { useKey } from '../../../web/lib/keys.js'
import { AppShell } from '../../../web/ui/AppShell.js'
import { Dialog, Embedded, PageHeader } from '../../../web/ui/index.js'
import { keepFramesEmpty } from '../helpers.js'

beforeEach(() => {
  vi.useFakeTimers()
  keepFramesEmpty()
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

// The glossary editor: its head stays at the top while its rows scroll.
it('is as high as the window has room when it fills it, whatever its document says', () => {
  render(<Embedded name="glossary" title="Statistics" isFilling />)
  expect(isWaiting()).toBe(true)
  says({ polyglots: 'height', height: 9000 })
  expect([isWaiting(), frame().style.blockSize, frame().className]).toEqual([false, '', 'ui-embedded ui-embedded-filling'])
})

it('listens to its own document alone, and to nothing that is no message of one', () => {
  render(<Embedded name="stats" title="Statistics" />)
  expect(frame().contentWindow).not.toBeNull()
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

// The rule goes by where the frame stands in the page, which a wrapper around
// either would break without a word.
it('takes the cap from the width of the page when it fills the window, and only then', () => {
  const css = readFileSync('web/ui/Embedded.css', 'utf8')
  const uncapped = /^(\S.*) \{ max-inline-size: none; \}$/m.exec(css)![1]!
  const page = (isFilling: boolean) => render(<AppShell nav={null} place="/glossary"><PageHeader title="Glossary" /><Embedded name="glossary" title="Statistics" isFilling={isFilling} /></AppShell>)
  const { container, unmount } = page(true)
  expect(container.querySelector(uncapped)).toBe(container.querySelector('.ui-page'))
  unmount()
  expect(page(false).container.querySelector(uncapped)).toBeNull()
})
