// @vitest-environment happy-dom
import { waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'

it('mounts the page into the root of the document', async () => {
  document.body.innerHTML = '<div id="root"></div>'
  await import('../../web/main.js')
  await waitFor(() => expect(document.getElementById('root')!.textContent).toBe('polyglots'))
})
