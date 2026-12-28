import { EventEmitter } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { askDesktop, openPage } from '../../src/serve/open-page.js'
import { openSignInPage } from '../../src/serve/sign-in.js'

const PAGE = 'file:///home/ada/polyglots/sign-in/sign-in-1-00.html'

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'polyglots-open-page-'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

/** An entry for the desktop in one of the folders that hold them. */
function entry(id: string, dir = join(home, '.local', 'share')): string {
  const file = join(dir, 'applications', id)
  mkdirSync(join(dir, 'applications'), { recursive: true })
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, '[Desktop Entry]\n')
  return file
}

type End = number | 'error' | 'stays'

/** A Linux desktop that starts nothing, and keeps what would have been. */
function desktop(says: { settings?: string; mime?: string; gio?: End[]; xdgOpen?: 'spawn' | 'error'; env?: NodeJS.ProcessEnv } = {}) {
  const started: string[][] = []
  const asked: string[][] = []
  const gio = [...(says.gio ?? [])]
  const spawn = vi.fn((command: string, args: string[]) => {
    started.push([command, ...args])
    const child = Object.assign(new EventEmitter(), { unref: () => {} })
    const end: End = command === 'gio' ? (gio.shift() ?? 0) : says.xdgOpen === 'error' ? 'error' : 'stays'
    queueMicrotask(() => {
      if (end === 'error') return child.emit('error', new Error('no such program'))
      child.emit('spawn')
      if (end !== 'stays') child.emit('exit', end)
    })
    return child
  })
  const ask = async (command: string, args: string[]) => {
    asked.push([command, ...args])
    return command === 'xdg-settings' ? says.settings : says.mime
  }
  const opts = { platform: 'linux' as const, env: { DISPLAY: ':0', HOME: home, XDG_DATA_DIRS: join(home, 'data'), ...says.env }, spawn: spawn as never, ask, launchMs: 50 }
  return { started, asked, opts }
}

// The handler of text/html can be a text editor (Ubuntu with XFCE), and
// xdg-open goes by that for a file.
it('gives a file to the default browser on Linux, and not to the handler of its type', async () => {
  const file = entry('firefox_firefox.desktop')
  const d = desktop({ settings: 'firefox_firefox.desktop\n' })
  expect(await openPage(PAGE, d.opts)).toBe(true)
  expect(d.started).toEqual([['gio', 'launch', file, PAGE]])
})

// XFCE on Ubuntu names debian-sensible-browser.desktop, which nothing installs.
it('asks who opens http when the first answer has no entry', async () => {
  const file = entry('xfce4-web-browser.desktop')
  const d = desktop({ settings: 'debian-sensible-browser.desktop', mime: 'xfce4-web-browser.desktop\n' })
  expect(await openPage(PAGE, d.opts)).toBe(true)
  expect(d.asked).toEqual([['xdg-settings', 'get', 'default-web-browser'], ['xdg-mime', 'query', 'default', 'x-scheme-handler/http']])
  expect(d.started).toEqual([['gio', 'launch', file, PAGE]])
})

it.each([
  ['no program answers', {}],
  ['no entry is found', { settings: 'gone-1f3a.desktop', mime: 'gone-2f3a.desktop' }],
  ['the browser cannot be started', { settings: 'a.desktop', mime: 'b.desktop', gio: [1, 1] as End[] }],
  ['there is no gio', { settings: 'a.desktop', gio: ['error'] as End[] }],
])('goes to xdg-open as before when %s', async (_, says) => {
  entry('a.desktop')
  entry('b.desktop')
  const d = desktop(says)
  expect(await openPage(PAGE, d.opts)).toBe(true)
  expect(d.started.at(-1)).toEqual(['xdg-open', PAGE])
  expect(d.started.filter(([command]) => command === 'xdg-open')).toHaveLength(1)
})

it('says so when xdg-open is missing too', async () => {
  expect(await openPage(PAGE, desktop({ xdgOpen: 'error' }).opts)).toBe(false)
})

it('takes a launcher that does not end for one that opened the page', async () => {
  entry('a.desktop')
  const d = desktop({ settings: 'a.desktop', gio: ['stays'] })
  expect(await openPage(PAGE, d.opts)).toBe(true)
  expect(d.started).toHaveLength(1)
})

// Each has a file where its name leads, so that only the check of the name is
// between it and the launcher. Windows has no such names, nor these folders.
it.skipIf(process.platform === 'win32').each(['../../evil.desktop', '/tmp/evil.desktop', 'evil', 'a b.desktop', 'a.desktop\nb.desktop', '$(id).desktop'])(
  'does not take %j for the name of an entry',
  async (id) => {
    entry(id)
    const d = desktop({ settings: id, mime: id })
    await openPage(PAGE, d.opts)
    expect(d.started).toEqual([['xdg-open', PAGE]])
  },
)

it.skipIf(process.platform === 'win32')('finds the entry in the folders of the desktop, the person\'s own first', async () => {
  const last = entry('a.desktop', join(home, 'second'))
  const env = { XDG_DATA_DIRS: `relative:${join(home, 'first')}:${join(home, 'second')}` }
  const open = async (more: NodeJS.ProcessEnv = {}) => {
    const d = desktop({ settings: 'a.desktop', env: { ...env, ...more } })
    await openPage(PAGE, d.opts)
    return d.started[0]![2]
  }
  expect(await open()).toBe(last)
  const flatpak = entry('b.desktop', join(home, '.local', 'share', 'flatpak', 'exports', 'share'))
  const d = desktop({ settings: 'b.desktop', env })
  await openPage(PAGE, d.opts)
  expect(d.started[0]![2]).toBe(flatpak)
  expect(await open({ XDG_DATA_HOME: join(home, 'own') })).toBe(last)
  const own = entry('a.desktop', join(home, 'own'))
  expect(await open({ XDG_DATA_HOME: join(home, 'own') })).toBe(own)
})

// Those go by the handler of http, which is the browser already.
it('leaves an http address, macOS and Windows as they were, and asks nothing', async () => {
  entry('a.desktop')
  const d = desktop({ settings: 'a.desktop' })
  await openPage('http://127.0.0.1:1/t/', d.opts)
  await openPage(PAGE, { ...d.opts, platform: 'darwin' })
  await openPage(PAGE, { ...d.opts, platform: 'win32' })
  expect(d.started).toEqual([['xdg-open', 'http://127.0.0.1:1/t/'], ['open', PAGE], ['cmd', '/c', 'start', '""', PAGE]])
  expect(d.asked).toEqual([])
})

it('asks and starts nothing where there is no screen', async () => {
  entry('a.desktop')
  const d = desktop({ settings: 'a.desktop' })
  expect(await openPage(PAGE, { ...d.opts, env: { HOME: home } })).toBe(false)
  expect(await openPage(PAGE, { ...d.opts, env: { ...d.opts.env, SSH_TTY: '/dev/x' } })).toBe(false)
  expect([...d.asked, ...d.started]).toEqual([])
})

// `ps` shows the arguments of every program to every user of the computer.
it.each([['the browser', [0]], ['xdg-open, after a browser that did not start', [1, 1]]])('gives no program the code that signs in: %s', async (_, gio) => {
  vi.stubEnv('POLYGLOTS_HOME', home)
  entry('a.desktop')
  const d = desktop({ settings: 'a.desktop', gio })
  const { file, opened } = await openSignInPage('http://127.0.0.1:4555/auth?code=s3cretc0de', (address) => openPage(address, d.opts))
  expect(opened).toBe(true)
  expect(file.startsWith(home)).toBe(true)
  expect(readFileSync(file, 'utf8')).toContain('s3cretc0de')
  expect(fileURLToPath(d.started.at(-1)!.at(-1)!)).toBe(file)
  const args = [...d.asked, ...d.started].flat().join('\n')
  expect(args).toContain('gio\nlaunch')
  expect(args).not.toMatch(/s3cretc0de|auth|code=|http:/)
})

const script = (body: string, name = 'answers'): string => {
  const file = join(home, name)
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
  return file
}

it.skipIf(process.platform === 'win32')('has the answer of a program, and none from one that fails or is not there', async () => {
  expect(await askDesktop(script('echo "$1.desktop"'), ['$(id)'], process.env, 15_000)).toBe('$(id).desktop\n')
  expect(await askDesktop(script('echo a.desktop; exit 4'), [], process.env, 15_000)).toBeUndefined()
  expect(await askDesktop(join(home, 'gone'), [], process.env)).toBeUndefined()
})

// What the script started holds its output open after the script is ended.
it.skipIf(process.platform === 'win32')('does not wait for a program that hangs, or for what it started', async () => {
  const began = Date.now()
  expect(await askDesktop(script('sleep 5; echo a.desktop'), [], process.env, 200)).toBeUndefined()
  expect(Date.now() - began).toBeLessThan(3000)
})

it.skipIf(process.platform === 'win32')('goes by how the real launcher ends', async () => {
  const log = join(home, 'log')
  const file = entry('a.desktop')
  script('echo a.desktop', 'xdg-settings')
  script('exit 1', 'xdg-mime')
  script(`echo "xdg-open $*" >> '${log}'`, 'xdg-open')
  vi.stubEnv('PATH', `${home}:${process.env.PATH}`)
  const opts = {
    platform: 'linux' as const,
    env: { PATH: process.env.PATH, DISPLAY: ':0', HOME: home },
    // Longer than the real limits: the first start of a new script takes macOS half a second, and more on a busy machine.
    ask: (command: string, args: string[], env: NodeJS.ProcessEnv) => askDesktop(command, args, env, 15_000),
    launchMs: 15_000,
  }
  const lines = async (count: number) => {
    await vi.waitFor(() => expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(count))
    return readFileSync(log, 'utf8').trim().split('\n')
  }
  script(`echo "gio $*" >> '${log}'`, 'gio')
  expect(await openPage(PAGE, opts)).toBe(true)
  expect(await lines(1)).toEqual([`gio launch ${file} ${PAGE}`])
  script('exit 2', 'gio')
  expect(await openPage(PAGE, opts)).toBe(true)
  expect(await lines(2)).toEqual([`gio launch ${file} ${PAGE}`, `xdg-open ${PAGE}`])
})
