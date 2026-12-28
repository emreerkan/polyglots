import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLoginItem, thisComputer, type LoginItemHost } from '../../src/serve/login-item.js'

// "Start polyglots when I sign in", under a home folder of the test's own, with
// a program that runs nothing. What a system makes of such an item is not seen
// here: no test may add one to the computer that it runs on.

// A folder as a person can have one: a space, a quote and letters beyond ASCII,
// and what the three kinds of file each have a meaning for.
let home: string
let node: string
let bin: string

beforeEach(() => {
  delete process.env.POLYGLOTS_HOME
  home = mkdtempSync(join(tmpdir(), 'polyglots-login-'))
  const program = join(home, `Şu "it's" & <my> $HOME 100% \`x\``)
  mkdirSync(program)
  node = join(program, 'node')
  bin = join(program, 'bin.js')
  for (const file of [node, bin]) writeFileSync(file, '')
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

type Run = LoginItemHost['run']
/** What PowerShell does, of which there is none here: a file with the words of the link in the letters of Windows. */
const powershell: Run = async (_file, _args, env) => {
  writeFileSync(env.POLYGLOTS_LINK!, Buffer.from(`L ${env.POLYGLOTS_TARGET} ${env.POLYGLOTS_ARGUMENTS} ${env.POLYGLOTS_DESCRIPTION}`, 'utf16le'))
}
function host(platform: NodeJS.Platform, patch: Partial<LoginItemHost> = {}) {
  const run = vi.fn<Run>(powershell)
  return { platform, home, env: { APPDATA: join(home, 'AppData'), SystemRoot: 'C:\\Windows' }, program: [node, bin], isFromSource: false, version: '1.16.0', run: run as Run, ...patch }
}
const FILES = {
  darwin: 'Library/LaunchAgents/tools.ada.polyglots.serve.plist',
  linux: '.config/autostart/polyglots-serve.desktop',
  win32: 'AppData/Microsoft/Windows/Start Menu/Programs/Startup/polyglots.lnk',
} as const
const PLATFORMS = Object.keys(FILES) as Array<keyof typeof FILES>
const at = (platform: keyof typeof FILES) => join(home, FILES[platform])

describe.each(PLATFORMS)('on %s', (platform) => {
  it('is there when it is switched on, and gone when it is off', async () => {
    const item = createLoginItem(host(platform))
    expect(item.isOn()).toBe(false)
    await item.set(true)
    expect(existsSync(at(platform))).toBe(true)
    expect(item.isOn()).toBe(true)
    // Twice is once.
    await item.set(true)
    expect(readdirSync(dirname(at(platform)))).toHaveLength(1)
    await item.set(false)
    expect(existsSync(at(platform))).toBe(false)
    await item.set(false)
    expect(item.isOn()).toBe(false)
  })

  it('leaves what somebody else has put under the name', async () => {
    mkdirSync(dirname(at(platform)), { recursive: true })
    writeFileSync(at(platform), 'mine')
    const item = createLoginItem(host(platform))
    await expect(item.set(true)).rejects.toThrow(at(platform))
    // There is nothing of polyglots' to take away.
    await item.set(false)
    expect(readFileSync(at(platform), 'utf8')).toBe('mine')
    expect(item.isOn()).toBe(false)
  })

  it('writes through no link', async () => {
    const other = join(home, 'other')
    mkdirSync(dirname(at(platform)), { recursive: true })
    await createLoginItem(host(platform)).set(true)
    writeFileSync(other, readFileSync(at(platform)))
    unlinkSync(at(platform))
    symlinkSync(other, at(platform))
    await expect(createLoginItem(host(platform)).set(true)).rejects.toThrow(at(platform))
    expect(lstatSync(at(platform)).isSymbolicLink()).toBe(true)
  })

  it.skipIf(platform === 'win32')('writes through no link that waits under the name it is first written by', async () => {
    const other = join(home, 'other')
    writeFileSync(other, 'mine')
    mkdirSync(dirname(at(platform)), { recursive: true })
    symlinkSync(other, `${at(platform)}.${process.pid}.tmp`)
    await expect(createLoginItem(host(platform)).set(true)).rejects.toMatchObject({ status: 500 })
    expect(readFileSync(other, 'utf8')).toBe('mine')
  })

  it('says in plain words that it could not be written', async () => {
    mkdirSync(dirname(dirname(at(platform))), { recursive: true })
    writeFileSync(dirname(at(platform)), 'a file in the place of the folder')
    await expect(createLoginItem(host(platform)).set(true)).rejects.toMatchObject({ status: 500, message: expect.stringMatching(/^polyglots could not add itself to what starts when you sign in/) })
  })
})

describe('the item', () => {
  it('of macOS starts the program by its full path at sign-in, once, with no shell', async () => {
    const { run, ...computer } = host('darwin')
    await createLoginItem({ ...computer, run }).set(true)
    const text = readFileSync(at('darwin'), 'utf8')
    const strings = [...text.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]!.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'))
    expect(strings).toEqual(['tools.ada.polyglots.serve', node, bin, 'serve', 'Interactive'])
    expect(text).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/)
    // It would come back after a stop.
    expect(text).not.toContain('KeepAlive')
    expect(run).not.toHaveBeenCalled()
    // Reads a file and says whether the system can.
    if (process.platform === 'darwin') {
      const read = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', at('darwin')], { encoding: 'utf8' }))
      expect(read.ProgramArguments).toEqual([node, bin, 'serve'])
    }
  })

  it('of Linux does the same, in the words of a desktop entry', async () => {
    const { run, ...computer } = host('linux')
    await createLoginItem({ ...computer, run }).set(true)
    const text = readFileSync(at('linux'), 'utf8')
    const exec = /^Exec=(.*)$/m.exec(text)![1]!
    // By itself: one that is not doubled reads the same below, and a desktop
    // drops it with the letter after it.
    expect(exec).toContain('100%% ')
    // As the specification reads it: the escapes of a value first, then the
    // quotes and theirs, and %% for a percent sign.
    const value = exec.replace(/\\\\/g, '\\')
    const words = [...value.matchAll(/"((?:\\.|[^"\\])*)"|(\S+)/g)].map((m) => (m[1] === undefined ? m[2]! : m[1].replace(/\\(.)/g, '$1')).replaceAll('%%', '%'))
    expect(words).toEqual([node, bin, 'serve'])
    expect(text).toMatch(/^Terminal=false$/m)
    expect(text).toMatch(/^Type=Application$/m)
    expect(run).not.toHaveBeenCalled()
  })

  it('of Linux is where the person has their settings', async () => {
    const config = join(home, 'elsewhere')
    const computer = host('linux')
    await createLoginItem({ ...computer, env: { XDG_CONFIG_HOME: config } }).set(true)
    expect(existsSync(join(config, 'autostart', 'polyglots-serve.desktop'))).toBe(true)
    // Not a relative one, which the specification has everybody ignore.
    await createLoginItem({ ...computer, env: { XDG_CONFIG_HOME: 'elsewhere' } }).set(true)
    expect(existsSync(at('linux'))).toBe(true)
  })

  it('of Windows is a shortcut that PowerShell makes, by a script that has no path in it', async () => {
    const run = vi.fn<Run>(powershell)
    await createLoginItem(host('win32', { run })).set(true)
    expect(run).toHaveBeenCalledTimes(1)
    const [file, args, env] = run.mock.calls[0]!
    expect(file).toBe(join('C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'))
    expect(args.join(' ')).not.toContain(home)
    expect(env).toMatchObject({ POLYGLOTS_LINK: at('win32'), POLYGLOTS_TARGET: node, POLYGLOTS_ARGUMENTS: `"${bin}" serve --background` })
  })

  // Nobody can run it here, so that it looks again is all there is to see: the
  // interface saves a question mark for a letter it lacks, and says nothing.
  it('of Windows is read again after it was saved, and is no item when it is another', async () => {
    const run = vi.fn<Run>(powershell)
    await createLoginItem(host('win32', { run })).set(true)
    const [, after] = run.mock.calls[0]![1].at(-1)!.split('$link.Save()')
    expect(after).toMatch(/CreateShortcut\(\$env:POLYGLOTS_LINK\)[^]*TargetPath -ne \$env:POLYGLOTS_TARGET[^]*Arguments -ne \$env:POLYGLOTS_ARGUMENTS[^]*Remove-Item -LiteralPath \$env:POLYGLOTS_LINK; exit 1/)
  })

  it('of Windows that was not made is said to be missing', async () => {
    for (const run of [async () => {}, async () => { throw new Error('This command is blocked') }]) {
      await expect(createLoginItem(host('win32', { run })).set(true)).rejects.toMatchObject({ status: 500 })
    }
  })

  it('is no file at all for a path that a line cannot hold', async () => {
    for (const platform of PLATFORMS) {
      await expect(createLoginItem(host(platform, { program: [node, `${bin}\nExec=evil`] })).set(true)).rejects.toMatchObject({ status: 500 })
      expect(existsSync(at(platform))).toBe(false)
    }
  })

  it.skipIf(process.platform === 'win32')('is written by nobody else', async () => {
    await createLoginItem(host('darwin')).set(true)
    expect(statSync(at('darwin')).mode & 0o022).toBe(0)
  })
})

describe('at the start of the server', () => {
  it.each(PLATFORMS)('makes the item of %s that a saved yes has none of, and takes away one that a no has', async (platform) => {
    const item = createLoginItem(host(platform))
    expect(await item.reconcile(true)).toBe(true)
    expect(item.isOn()).toBe(true)
    expect(await item.reconcile(false)).toBe(false)
    expect(item.isOn()).toBe(false)
  })

  // As the lists of macOS, Windows and the desktops of Linux let them do.
  it.each(PLATFORMS)('takes an item of %s that the person has deleted for their no', async (platform) => {
    const item = createLoginItem(host(platform))
    await item.set(true)
    unlinkSync(at(platform))
    expect(await item.reconcile(true)).toBe(false)
    expect(item.isOn()).toBe(false)
    // A yes after that is a new one.
    await item.set(true)
    expect(await item.reconcile(true)).toBe(true)
    expect(item.isOn()).toBe(true)
  })

  // With nvm or fnm each Node.js has a polyglots of its own, and the old one
  // stays when the person goes on to the next.
  it('has a newer copy take the place of an older one that is still there, and not the other way round', async () => {
    const next = join(home, 'next-bin.js')
    writeFileSync(next, '')
    const old = createLoginItem(host('darwin'))
    const newer = createLoginItem(host('darwin', { program: [node, next], version: '1.17.0' }))
    await old.set(true)
    await newer.reconcile(true)
    expect(readFileSync(at('darwin'), 'utf8')).toContain('next-bin.js')
    await old.reconcile(true)
    expect(readFileSync(at('darwin'), 'utf8')).toContain('next-bin.js')
  })

  it('leaves one that starts another copy, as long as that is there', async () => {
    await createLoginItem(host('darwin')).set(true)
    const before = readFileSync(at('darwin'), 'utf8')
    const other = join(home, 'other-bin.js')
    writeFileSync(other, '')
    const item = createLoginItem(host('darwin', { program: [node, other] }))
    await item.reconcile(true)
    expect(readFileSync(at('darwin'), 'utf8')).toBe(before)
    // As after an update of the Node.js, or when polyglots has moved.
    unlinkSync(bin)
    await item.reconcile(true)
    expect(readFileSync(at('darwin'), 'utf8')).toContain('other-bin.js')
  })

  it('does nothing for a polyglots that runs from its source, which is somebody at work on it', async () => {
    const item = createLoginItem(host('darwin', { isFromSource: true }))
    expect(await item.reconcile(true)).toBe(true)
    expect(existsSync(at('darwin'))).toBe(false)
    // Their folder is there until the work is done, and the item for longer.
    await expect(item.set(true)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/installed/) })
    expect(existsSync(at('darwin'))).toBe(false)
    // The setting is one for every copy, so a no counts.
    await createLoginItem(host('darwin')).set(true)
    await item.set(false)
    expect(existsSync(at('darwin'))).toBe(false)
  })
})

// Its settings are not those of the person's own polyglots, whose item it
// would take away.
describe('with POLYGLOTS_HOME set', () => {
  it('is left alone, and cannot be switched on', async () => {
    await createLoginItem(host('darwin')).set(true)
    const computer = host('darwin')
    const item = createLoginItem({ ...computer, env: { ...computer.env, POLYGLOTS_HOME: join(home, 'trial') } })
    expect(item.isOn()).toBe(false)
    await item.reconcile(false)
    await item.set(false)
    expect(existsSync(at('darwin'))).toBe(true)
    await expect(item.set(true)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('POLYGLOTS_HOME') })
  })
})

it('goes to the home folder of whoever runs it, by the program that runs', () => {
  const computer = thisComputer()
  expect(computer.home).toBe(homedir())
  expect(computer.program[0]).toBe(process.execPath)
  expect(computer.program.at(-1)).toMatch(/src[\\/]bin\.ts$/)
  expect(computer.isFromSource).toBe(true)
})
