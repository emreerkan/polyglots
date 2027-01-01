import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installedVersion, watchInstalled } from '../../src/serve/new-version.js'
import { fakeServices } from './services.js'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'polyglots-installed-'))
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(root, { recursive: true, force: true })
})
const install = (version: unknown): void => {
  mkdirSync(join(root, 'dist'), { recursive: true })
  writeFileSync(join(root, 'dist', 'version.json'), JSON.stringify({ version }))
}

it('is the version in the files of this polyglots, when it is newer than the one that runs', () => {
  install('1.17.0')
  expect(installedVersion('1.16.0', root)).toBe('1.17.0')
  expect(installedVersion('1.17.0', root)).toBeUndefined()
  expect(installedVersion('1.18.0', root)).toBeUndefined()
})

it('is none while the files are being replaced, or hold something else', () => {
  expect(installedVersion('1.16.0', root)).toBeUndefined()
  // A checkout after a pull or in a release: the number is there before the code.
  writeFileSync(join(root, 'package.json'), '{"version":"1.17.0"}')
  expect(installedVersion('1.16.0', root)).toBeUndefined()
  for (const version of ['<b>1.17.0</b>', 7, undefined]) {
    install(version)
    expect(installedVersion('1.16.0', root)).toBeUndefined()
  }
  writeFileSync(join(root, 'dist', 'version.json'), '{')
  expect(installedVersion('1.16.0', root)).toBeUndefined()
})

it('is told to the pages once, when it comes', () => {
  vi.useFakeTimers()
  let installed: string | undefined
  const services = fakeServices({ installedVersion: () => installed })
  const told: string[] = []
  services.changes.subscribe((what) => told.push(what))
  const stop = watchInstalled(services, 1000)
  vi.advanceTimersByTime(3000)
  expect(told).toEqual([])
  installed = '1.17.0'
  vi.advanceTimersByTime(3000)
  expect(told).toEqual(['setup'])
  stop()
  installed = '1.18.0'
  vi.advanceTimersByTime(3000)
  expect(told).toEqual(['setup'])
})
