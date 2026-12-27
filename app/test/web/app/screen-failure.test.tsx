// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ScreenFailure } from '../../../web/app/ScreenFailure.js'

afterEach(cleanup)

const Broken = (): never => {
  throw new Error('cannot read x of undefined')
}

it('keeps the mistake of one screen to that screen, and says what it was', () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const page = (path: string, child: React.ReactNode) => <><nav>sections</nav><ScreenFailure place={path}>{child}</ScreenFailure></>
  const { rerender } = render(page('/a', <Broken />))
  expect(screen.getByRole('navigation')).toBeDefined()
  expect(screen.getByText('This page has stopped working').parentElement!.textContent).toContain('cannot read x of undefined')
  // Another screen is another try.
  rerender(page('/b', <p>fine</p>))
  expect(screen.getByText('fine')).toBeDefined()
  report.mockRestore()
})
