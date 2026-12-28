// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it } from 'vitest'
import { AppShell } from '../../web/ui/AppShell.js'
import { Embedded, PageHeader } from '../../web/ui/index.js'
import { keepFramesEmpty } from '../web/helpers.js'

afterEach(cleanup)

// The rule goes by where the frame stands in the page, which a wrapper around
// either would break without a word. Here and not beside the other tests of the
// component, as those have no types of Node's to read its styles with.
it('takes the cap from the width of the page when an embedded document fills the window, and only then', () => {
  keepFramesEmpty()
  const css = readFileSync('web/ui/Embedded.css', 'utf8')
  const uncapped = /^(\S.*) \{ max-inline-size: none; \}$/m.exec(css)![1]!
  const page = (isFilling: boolean) =>
    render(<AppShell nav={null} place="/glossary"><PageHeader title="Glossary" /><Embedded name="glossary" title="Glossary" isFilling={isFilling} /></AppShell>)
  const { container, unmount } = page(true)
  expect(container.querySelector('.ui-page')).not.toBeNull()
  expect(container.querySelector(uncapped)).toBe(container.querySelector('.ui-page'))
  unmount()
  expect(page(false).container.querySelector(uncapped)).toBeNull()
})
