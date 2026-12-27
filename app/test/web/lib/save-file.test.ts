// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { saveFile } from '../../../web/lib/save-file.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('has the browser save the bytes under the name, and lets them go later', () => {
  const bytes = new Blob(['msgid'])
  const make = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
  const letGo = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const clicked: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push(this.download, this.href)
  })
  saveFile('çeviri "1".po', bytes)
  expect(make).toHaveBeenCalledWith(bytes)
  expect(clicked).toEqual(['çeviri "1".po', 'blob:x'])
  // Some browsers read them only once the person has chosen a place.
  vi.advanceTimersByTime(30_000)
  expect(letGo).not.toHaveBeenCalled()
  vi.advanceTimersByTime(60_000)
  expect(letGo).toHaveBeenCalledWith('blob:x')
})
