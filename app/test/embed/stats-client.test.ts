// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { demoPayloads } from '../../src/stats/demo.js'
import { boot, type Client } from '../../src/stats/page/client.js'
import type { Range, StatsPayload } from '../../src/stats/page/model.js'

// The statistics as a part of the web interface: the same views, with what
// stands around them left to the page.

const demo = demoPayloads()
let client: Client | undefined
let load: ReturnType<typeof vi.fn<(range: Range) => Promise<StatsPayload | 'busy' | undefined>>>

beforeEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '/embed/stats/')
  document.documentElement.dataset.theme = 'auto'
  document.title = 'Statistics'
  document.body.innerHTML = '<div id="root"></div><div id="tip" role="tooltip" hidden></div>'
  load = vi.fn(async (range: Range) => demo[range])
})
afterEach(() => {
  client?.stop()
  client = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const start = () => (client = boot(document, window, { part: { payload: demo.all, load } }))
const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click()
const isOpen = (view: string) => document.getElementById(view)!.classList.contains('active')

describe('the statistics in the web interface', () => {
  it('draw themselves, without the title, the theme and the foot, which the page has', () => {
    start()
    expect(isOpen('overview')).toBe(true)
    expect(document.querySelector('h1, [data-theme-set], footer')).toBeNull()
    expect(document.querySelectorAll('[data-range]')).toHaveLength(4)
    expect(document.querySelector('[data-lang="tr"]')).not.toBeNull()
  })

  it('leave the theme and the title as the page has set them', () => {
    localStorage.setItem('polyglots-stats-theme', 'dark')
    start()
    click('[data-range="30d"]')
    expect([document.documentElement.dataset.theme, document.title]).toEqual(['auto', 'Statistics'])
  })

  it('ask the page for another range, and keep the choices', async () => {
    start()
    click('[data-range="30d"]')
    await client!.idle()
    expect(load).toHaveBeenCalledWith('30d')
    expect(document.querySelector('[data-range="30d"]')!.getAttribute('aria-current')).toBe('true')
    click('[data-view="projects"]')
    client!.stop()
    start()
    await client!.idle()
    expect(isOpen('projects')).toBe(true)
    expect(document.querySelector('[data-range="30d"]')!.getAttribute('aria-current')).toBe('true')
  })

  describe('open in the language of the locale', () => {
    const open = (code?: string) => {
      client?.stop()
      const { locale: _, ...all } = demo.all
      client = boot(document, window, { part: { payload: code === undefined ? all : { ...all, locale: { name: 'Any', code } }, load } })
      return document.documentElement.lang
    }

    it('when the page has it, and in English otherwise', () => {
      expect([open('tr_TR'), open('hi_IN'), open('de_DE'), open()]).toEqual(['tr', 'hi', 'en', 'en'])
      expect(open('tr_TR')).toBe('tr')
      expect(document.querySelector('[data-lang="tr"]')!.getAttribute('aria-current')).toBe('true')
      expect(document.getElementById('root')!.textContent).toContain('dizge')
    })

    it('whatever was chosen before', () => {
      localStorage.setItem('polyglots-stats-lang', 'hi')
      expect([open('tr_TR'), open('de_DE')]).toEqual(['tr', 'en'])
    })

    it('and keep a choice of the switch until they open again', async () => {
      open('tr_TR')
      click('[data-lang="hi"]')
      expect(document.documentElement.lang).toBe('hi')
      click('[data-range="30d"]')
      await client!.idle()
      expect(document.documentElement.lang).toBe('hi')
      expect(localStorage.getItem('polyglots-stats-lang')).toBeNull()
      expect(open('tr_TR')).toBe('tr')
    })
  })

  // Each would be one more step for the browser's way back.
  it('open a view without a new place in the history', () => {
    start()
    const before = history.length
    click('[data-view="reviews"]')
    expect([isOpen('reviews'), history.length, location.hash]).toEqual([true, before, ''])
  })

  it('say that the numbers cannot be read just now, and keep the last ones', async () => {
    start()
    load.mockResolvedValue('busy')
    click('[data-range="90d"]')
    await client!.idle()
    expect(document.querySelector<HTMLElement>('.busy')!.hidden).toBe(false)
    expect(document.querySelector('[data-range="all"]')!.getAttribute('aria-current')).toBe('true')
  })

  // The policy of the server lets an image come from the origin or a data:
  // address, and refuses a blob:.
  it('make the share image from a data: address', async () => {
    const sources: string[] = []
    vi.stubGlobal('Image', class {
      onload?: () => void
      set src(value: string) {
        sources.push(value)
        queueMicrotask(() => this.onload?.())
      }
    })
    const blobs: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => (blobs.push(blob as Blob), 'blob:x'))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ scale() {}, drawImage() {} } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['png'], { type: 'image/png' })))
    const saved = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    client = boot(document, window, { part: { payload: { ...demo.all, locale: { name: 'Turkish', code: 'tr_TR' } }, load } })
    document.querySelector('[data-save-image]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/)
    expect(decodeURIComponent(sources[0]!.slice(sources[0]!.indexOf(',') + 1))).toMatch(/^<svg .*>Turkish, tr_TR<.*<\/svg>$/s)
    expect(blobs.map(({ type }) => type)).toEqual(['image/png'])
  })
})

// A frame is as high as what is in it, so what stands below its end is cut off.
it('shows a tip above what it is of where there is no room below', () => {
  start()
  const tip = document.getElementById('tip')!
  vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue({ height: 500 } as DOMRect)
  Object.defineProperty(tip, 'offsetHeight', { value: 60, configurable: true })
  const slice = document.querySelector('.slice')!
  const at = (top: number) => {
    vi.spyOn(slice, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 20, top, bottom: top + 20 } as DOMRect)
    slice.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    return tip.style.top
  }
  expect([at(100), at(450)]).toEqual(['128px', '382px'])
})
