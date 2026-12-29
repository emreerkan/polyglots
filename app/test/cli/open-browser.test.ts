import { expect, it, vi } from 'vitest'
import { main } from '../../src/cli.js'
import { openPage } from '../../src/serve/open-page.js'

vi.mock('../../src/serve/open-page.js', () => ({ openPage: vi.fn(async () => true) }))

// openInBrowser would give the sign-in page, a file, to the handler of its
// type, and every other test puts an opener of its own in its place.
it('opens the sign-in page with what finds the default browser', async () => {
  const code = await main(['serve', '--open'], {
    env: {},
    serve: async (_options, deps) => ((await deps.openBrowser('file:///sign-in.html')) ? 0 : 1),
  })
  expect(code).toBe(0)
  expect(openPage).toHaveBeenCalledWith('file:///sign-in.html')
})

// The type of the opener lets a wrapper drop it without a word.
it('passes on which browser the page is for', async () => {
  await main(['serve'], {
    env: {},
    serve: async (_options, deps) => ((await deps.openBrowser('file:///sign-in.html', { browser: 'chrome' })) ? 0 : 1),
  })
  expect(openPage).toHaveBeenLastCalledWith('file:///sign-in.html', { browser: 'chrome' })
})
