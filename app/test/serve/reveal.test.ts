import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { checkFolder, showInFolder } from '../../src/serve/reveal.js'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'polyglots-reveal-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** Starts nothing, and keeps what would have been. */
function opener(says: 'spawn' | 'error' = 'spawn') {
  const started: Array<[string, string[]]> = []
  const spawn = vi.fn((command: string, args: string[]) => {
    started.push([command, args])
    const child = Object.assign(new EventEmitter(), { unref: () => {} })
    queueMicrotask(() => child.emit(says, new Error('no such program')))
    return child
  })
  return { started, spawn: spawn as never }
}
const DESKTOP = { DISPLAY: ':0' }

it('has Finder select it on macOS, by its path as one argument, and never open it', async () => {
  const { started, spawn } = opener()
  const folder = join(dir, 'R&D "files"')
  expect(await showInFolder(folder, undefined, { platform: 'darwin', env: {}, spawn })).toBe(true)
  expect(await showInFolder(folder, join(folder, 'a.po'), { platform: 'darwin', env: {}, spawn })).toBe(true)
  expect(started).toEqual([['open', ['-R', folder]], ['open', ['-R', join(folder, 'a.po')]]])
})

// A folder is an application to macOS by a flag of Finder's as well, with
// nothing in its name that says so. No check here can see all of them, so what
// counts is that nothing is ever given to `open` to be opened.
it.each(['T.driver', 'T.simulatorapp', 'T.app', 'plain'])('selects %s too, and does not open it', async (name) => {
  const { started, spawn } = opener()
  mkdirSync(join(dir, name, 'Contents', 'MacOS'), { recursive: true })
  await showInFolder(join(dir, name), undefined, { platform: 'darwin', env: {}, spawn })
  expect(started).toEqual([['open', ['-R', join(dir, name)]]])
})

it('opens the folder on Windows and Linux, as an address a shell reads as one word', async () => {
  const { started, spawn } = opener()
  const folder = join(dir, 'R&D files')
  const address = pathToFileURL(folder).href.replace('&', '%26')
  await showInFolder(folder, join(folder, 'a.po'), { platform: 'win32', env: {}, spawn })
  await showInFolder(folder, join(folder, 'a.po'), { platform: 'linux', env: DESKTOP, spawn })
  expect(started).toEqual([['cmd', ['/c', 'start', '""', address]], ['xdg-open', [address]]])
})

it('says so when there is no desktop, or nothing that opens folders', async () => {
  const { started, spawn } = opener()
  expect(await showInFolder(dir, undefined, { platform: 'darwin', env: { SSH_TTY: '/dev/x' }, spawn })).toBe(false)
  expect(await showInFolder(dir, undefined, { platform: 'linux', env: {}, spawn })).toBe(false)
  expect(started).toEqual([])
  expect(await showInFolder(dir, undefined, { platform: 'darwin', env: {}, spawn: opener('error').spawn })).toBe(false)
})

it('takes only what is a folder', () => {
  writeFileSync(join(dir, 'run.sh'), '#!/bin/sh')
  for (const platform of ['darwin', 'win32', 'linux'] as const) {
    expect(() => checkFolder(join(dir, 'run.sh'), platform)).toThrow(expect.objectContaining({ status: 403 }))
    expect(() => checkFolder(join(dir, 'gone'), platform)).toThrow(expect.objectContaining({ status: 404 }))
    expect(() => checkFolder(dir, platform)).not.toThrow()
  }
})

it.skipIf(process.platform === 'win32')('refuses a program by its name on macOS, seen through a link, and nowhere else', () => {
  mkdirSync(join(dir, 'x.plugin', 'in it'), { recursive: true })
  symlinkSync(join(dir, 'x.plugin'), join(dir, 'harmless'))
  for (const name of ['x.plugin', 'x.plugin/in it', 'harmless']) {
    expect(() => checkFolder(join(dir, name), 'darwin')).toThrow(expect.objectContaining({ status: 403 }))
    expect(() => checkFolder(join(dir, name), 'linux')).not.toThrow()
  }
})
