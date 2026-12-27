// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Button } from 'react-aria-components'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(cleanup)

// The page's components are built on React Aria, and the page shares its React
// with Ink, which decides the version. An update of either can leave the two
// at odds, or bring in a second copy of React, whose hooks then fail. This
// says so by itself, before every screen fails at once.
it('renders and presses a React Aria button under the React that Ink uses', () => {
  const onPress = vi.fn()
  render(<Button onPress={onPress}>Review</Button>)
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  expect(onPress).toHaveBeenCalledTimes(1)
})
