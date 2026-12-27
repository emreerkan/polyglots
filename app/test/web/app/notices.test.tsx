// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState, useSyncExternalStore } from 'react'
import { afterEach, expect, it } from 'vitest'
import type { Notice, UseNotice } from '../../../web/app/notices.js'
import { NoticeBar } from '../../../web/app/NoticeBar.js'
import { AppShell, LiveRegion } from '../../../web/ui/index.js'

afterEach(cleanup)

/** A source that a test changes from outside, as an event of the server would. */
function source(first?: Notice) {
  let now = first
  let hear = (): void => {}
  const use: UseNotice = () => useSyncExternalStore((listener) => ((hear = listener), () => {}), () => now)
  return { use, set: (next?: Notice) => act(() => { now = next; hear() }) }
}
const page = (...sources: UseNotice[]) => <><AppShell place="/" nav={null} notice={<NoticeBar sources={sources} />}><p>The page</p></AppShell><LiveRegion /></>
const said = () => document.querySelector('.ui-hidden[data-live-announcer]')!.textContent

it('stand above the page, each while its source gives one, and are announced', () => {
  const version = source()
  const stopping = source({ text: 'polyglots is stopping.', tone: 'warn' })
  render(page(version.use, stopping.use))
  const main = screen.getByRole('main')
  expect(main.textContent).toBe('polyglots is stopping.The page')
  version.set({ title: 'A new version is there', text: 'The update takes effect when the runs end.' })
  expect(main.textContent).toBe('A new version is thereThe update takes effect when the runs end.polyglots is stopping.The page')
  expect(said()).toContain('A new version is there The update takes effect when the runs end.')
  stopping.set()
  version.set()
  expect(main.textContent).toBe('The page')
})

it('can be closed only when they say so, and can lead somewhere', () => {
  function useNew(): Notice | undefined {
    const [isRead, setRead] = useState(false)
    return isRead ? undefined : { text: 'New in this version.', action: { label: 'Read more', href: '/settings' }, onDismiss: () => setRead(true) }
  }
  render(page(useNew, source({ text: 'polyglots is stopping.' }).use))
  expect(screen.getByRole('link', { name: 'Read more' }).getAttribute('href')).toBe('/settings')
  expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(screen.getByRole('main').textContent).toBe('polyglots is stopping.The page')
})
