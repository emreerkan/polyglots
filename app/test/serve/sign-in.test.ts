import fs, { chmodSync, existsSync, mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { serveDir, visibleDir } from '../../src/paths.js'
import { openSignInPage, sweepSignInPages } from '../../src/serve/sign-in.js'

const posix = process.platform !== 'win32'
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
const open = () => openSignInPage('http://127.0.0.1:29118/auth?code=x', async () => true)
const pagesIn = (dir: string): string[] => readdirSync(dir).filter((name) => name.startsWith('sign-in-'))

// Linux is where the page goes to the folder the person sees.
describe.skipIf(!posix)('the folder of the sign-in page, on Linux', () => {
  beforeEach(() => Object.defineProperty(process, 'platform', { ...platform, value: 'linux' }))
  afterEach(() => Object.defineProperty(process, 'platform', platform))

  const folder = () => join(visibleDir(), 'sign-in')

  it('is one of its own in the folder the person sees, made for its owner alone (N-21)', async () => {
    const before = process.umask(0o002)
    try {
      const { file, note } = await open()
      expect(dirname(file)).toBe(folder())
      expect(statSync(folder()).mode & 0o777).toBe(0o700)
      expect(note).toBeUndefined()
    } finally {
      process.umask(before)
    }
  })

  // Ubuntu makes every folder writable by the person's group.
  it.each([0o775, 0o777])('does not depend on the mode of the folder around it (N-21, mode %o)', async (mode) => {
    mkdirSync(visibleDir())
    chmodSync(visibleDir(), mode)
    expect(dirname((await open()).file)).toBe(folder())
    expect(statSync(visibleDir()).mode & 0o777).toBe(mode)
  })

  it.each<[string, () => void]>([
    ['others can write to it', () => (mkdirSync(folder(), { recursive: true }), chmodSync(folder(), 0o770))],
    ['others can read it', () => (mkdirSync(folder(), { recursive: true }), chmodSync(folder(), 0o755))],
    ['it is a link', () => (mkdirSync(join(visibleDir(), 'else'), { recursive: true, mode: 0o700 }), symlinkSync(join(visibleDir(), 'else'), folder()))],
    ['it is a link to nothing', () => (mkdirSync(visibleDir()), symlinkSync('/no/such/folder', folder()))],
    ['it is a file', () => (mkdirSync(visibleDir()), writeFileSync(folder(), ''))],
  ])('is refused, by name, when %s (N-21)', async (_, put) => {
    put()
    await expect(open()).rejects.toThrow(folder())
    expect(readdirSync(visibleDir(), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.html'))).toEqual([])
  })

  it('is refused, by name, when it belongs to another user (N-21)', async () => {
    const uid = process.getuid!()
    const getuid = vi.spyOn(process, 'getuid').mockReturnValue(uid + 1)
    try {
      await expect(open()).rejects.toThrow(folder())
    } finally {
      getuid.mockRestore()
    }
  })

  it('is checked again before each page (N-21)', async () => {
    await open()
    chmodSync(folder(), 0o777)
    await expect(open()).rejects.toThrow(folder())
  })

  it('is not the only place the sweep looks in: earlier versions wrote beside the files of the person', async () => {
    const name = `sign-in-29118-${'0'.repeat(16)}.html`
    for (const dir of [visibleDir(), serveDir()]) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, name), '')
      writeFileSync(join(dir, 'sign-in-notes.html'), '')
    }
    const { file } = await open()
    sweepSignInPages(29118)()
    expect(existsSync(file)).toBe(false)
    for (const dir of [visibleDir(), serveDir()]) expect(readdirSync(dir)).not.toContain(name)
    expect(pagesIn(visibleDir())).toEqual(['sign-in-notes.html'])
  })

  it.each<[string, () => void]>([
    ['a file', () => writeFileSync(visibleDir(), 'mine')],
    ['a link to nothing', () => symlinkSync('/no/such/folder', visibleDir())],
  ])('is the hidden one, and that is said, when %s has its name (N-23)', async (_, put) => {
    put()
    const { file, note } = await open()
    expect(dirname(file)).toBe(join(serveDir(), 'sign-in'))
    expect(note).toContain(`${visibleDir()} is not a folder`)
    expect(note).toContain(serveDir())
    // The sweep finds it there too.
    sweepSignInPages(29118)()
    expect(existsSync(file)).toBe(false)
  })
})

describe.skipIf(!posix)('the sign-in page, on a disk that keeps no modes (N-22)', () => {
  const { statSync: realStat } = fs
  afterEach(() => {
    fs.statSync = realStat
    syncBuiltinESMExports()
  })

  it('is removed again, and never given to a browser', async () => {
    fs.statSync = ((path: string, options?: object) => {
      const found = realStat(path, options)
      return found?.isFile() ? Object.assign(found, { mode: 0o100644 }) : found
    }) as typeof realStat
    syncBuiltinESMExports()
    let opened = false
    await expect(openSignInPage('http://127.0.0.1:29118/auth?code=x', async () => (opened = true))).rejects.toThrow('Other users can read')
    expect(opened).toBe(false)
    expect(pagesIn(join(serveDir(), 'sign-in'))).toEqual([])
  })
})
