import fs, { chmodSync, existsSync, mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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

  it('is made for its owner alone (N-21)', async () => {
    const before = process.umask(0o002)
    try {
      const { file, note } = await open()
      expect(dirname(file)).toBe(visibleDir())
      expect(statSync(visibleDir()).mode & 0o777).toBe(0o700)
      expect(note).toBeUndefined()
    } finally {
      process.umask(before)
    }
  })

  it.each([0o775, 0o757, 0o777])('is refused, by name, when others can write to it (N-21, mode %o)', async (mode) => {
    mkdirSync(visibleDir())
    chmodSync(visibleDir(), mode)
    await expect(open()).rejects.toThrow(`Other users can write to ${visibleDir()}`)
    expect(readdirSync(visibleDir())).toEqual([])
  })

  it('is used as it is when others can only read it', async () => {
    mkdirSync(visibleDir())
    chmodSync(visibleDir(), 0o755)
    expect(dirname((await open()).file)).toBe(visibleDir())
    expect(statSync(visibleDir()).mode & 0o777).toBe(0o755)
  })

  it.each<[string, () => void]>([
    ['a file', () => writeFileSync(visibleDir(), 'mine')],
    ['a link to nothing', () => symlinkSync('/no/such/folder', visibleDir())],
  ])('is the hidden one, and that is said, when %s has its name (N-23)', async (_, put) => {
    put()
    const { file, note } = await open()
    expect(dirname(file)).toBe(serveDir())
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
    expect(pagesIn(serveDir())).toEqual([])
  })
})
