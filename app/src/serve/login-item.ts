import { execFile } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { serveDir } from '../paths.js'
import { isNewer } from '../update/index.js'
import { VERSION } from '../version.js'
import { cliLaunch } from './jobs.js'
import { ApiError } from './router.js'

// "Start polyglots when I sign in": a file in the person's own folders, which
// their system starts programs by. Nothing here needs an administrator.
//
// macOS: a LaunchAgent. It is read at the next sign-in, so launchctl is never
// asked: loading it now would start a second server beside the one that writes
// it.
//
// Linux: an entry in the autostart folder, and not a unit of systemd. The
// desktop starts it, so the server knows of the screen and can open a browser
// for a window that asks to sign in. A unit starts without that, needs
// systemctl to be switched on, and is not there on every system.
//
// Windows: a shortcut in the Startup folder, and not the Run key of the
// registry. A program with no window of its own gets one there from the
// system, and only a shortcut can say that it is to be a small one. It is also
// what the person finds without a tool. One that they delete by hand, there or
// on another system, is their no: it is not made again.
//
// Each names the program by its full path, as the installers' shortcuts do. No
// line for a shell is made of a path anywhere: a path is a person's own name
// often enough, with a quote or a space in it.

const MARK = 'Written by polyglots, for "Start polyglots when I sign in"'
const LABEL = 'tools.ada.polyglots.serve'
const RUN_TIMEOUT_MS = 30_000

// A script that is the same for everybody. What differs comes in variables,
// which PowerShell does not read as code. The link is read again, because
// this interface writes a question mark for a letter that the system's old
// code page lacks, and says nothing.
const MAKE_LINK = [
  "$ErrorActionPreference = 'Stop'",
  '$shell = New-Object -ComObject WScript.Shell',
  '$link = $shell.CreateShortcut($env:POLYGLOTS_LINK)',
  '$link.TargetPath = $env:POLYGLOTS_TARGET',
  '$link.Arguments = $env:POLYGLOTS_ARGUMENTS',
  '$link.Description = $env:POLYGLOTS_DESCRIPTION',
  // Minimised, for the moment until `--background` has started the server.
  '$link.WindowStyle = 7',
  '$link.Save()',
  '$made = $shell.CreateShortcut($env:POLYGLOTS_LINK)',
  'if ($made.TargetPath -ne $env:POLYGLOTS_TARGET -or $made.Arguments -ne $env:POLYGLOTS_ARGUMENTS) { Remove-Item -LiteralPath $env:POLYGLOTS_LINK; exit 1 }',
].join('; ')

export interface LoginItemHost {
  platform: NodeJS.Platform
  home: string
  env: NodeJS.ProcessEnv
  /** The program and what comes before the command: Node.js and the script, by their full paths. */
  program: string[]
  isFromSource: boolean
  version: string
  /** Runs a program to its end, with these variables beside its own. Rejects when it fails. Only Windows needs one. */
  run(file: string, args: string[], env: Record<string, string>): Promise<void>
}

export interface LoginItem {
  /** Whether there is one that polyglots wrote. */
  isOn(): boolean
  /** Makes it or takes it away. Rejects with words for the page. */
  set(isOn: boolean): Promise<void>
  /**
   * For the start of the server: has the item agree with the setting, which
   * can be older than the item, or come from another computer. Gives what the
   * setting has to be: false for a yes whose item the person has deleted.
   *
   * An item that starts another copy of polyglots stays while that copy is
   * there and not older than this one. With two of the same version each would
   * otherwise take it from the other at every start.
   */
  reconcile(isWanted: boolean): Promise<boolean>
}

export function thisComputer(): LoginItemHost {
  const { command, args } = cliLaunch()
  return {
    platform: process.platform,
    home: homedir(),
    env: process.env,
    program: [command, ...args],
    isFromSource: args.length > 1,
    version: VERSION,
    run: (file, given, env) =>
      new Promise((resolve, reject) => {
        execFile(file, given, { env: { ...process.env, ...env }, windowsHide: true, timeout: RUN_TIMEOUT_MS }, (err) => (err ? reject(err) : resolve()))
      }),
  }
}

const inXml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

function launchAgent(command: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- ${MARK}. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${command.map((part) => `    <string>${inXml(part)}</string>`).join('\n')}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <!-- Or the runs that it starts are slowed down, as work nobody waits for. -->
  <key>ProcessType</key>
  <string>Interactive</string>
</dict>
</plist>
`
}

// Two rules, one over the other: in quotes, four signs have a backslash
// before them, and in a value each backslash is written twice. A percent sign
// begins a field.
const inExec = (part: string): string => `"${part.replace(/[\\"`$]/g, '\\$&').replaceAll('\\', '\\\\').replaceAll('%', '%%')}"`

function autostartEntry(command: string[]): string {
  return `[Desktop Entry]
# ${MARK}.
Type=Application
Name=polyglots
Comment=Review and translate WordPress .po files
Exec=${command.map(inExec).join(' ')}
Terminal=false
`
}

/** Where the item is, and how to make it. */
function kindOf(host: LoginItemHost): { file: string; write(file: string): Promise<void> } {
  const text = (content: string) => async (file: string): Promise<void> => {
    const tmp = `${file}.${process.pid}.tmp`
    try {
      writeFileSync(tmp, content, { mode: 0o644, flag: 'wx' })
      renameSync(tmp, file)
    } finally {
      rmSync(tmp, { force: true })
    }
  }
  if (host.platform === 'darwin') {
    return { file: join(host.home, 'Library', 'LaunchAgents', `${LABEL}.plist`), write: text(launchAgent([...host.program, 'serve'])) }
  }
  if (host.platform === 'win32') {
    const [target = '', ...args] = host.program
    const roaming = host.env.APPDATA ?? join(host.home, 'AppData', 'Roaming')
    return {
      file: join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'polyglots.lnk'),
      write: (file) =>
        // By its place, since the folder of the one that the PATH finds first
        // can be anybody's.
        host.run(join(host.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', MAKE_LINK], {
          POLYGLOTS_LINK: file,
          POLYGLOTS_TARGET: target,
          // Quotes are enough: no name on Windows can have one in it.
          POLYGLOTS_ARGUMENTS: [...args.map((arg) => `"${arg}"`), 'serve', '--background'].join(' '),
          POLYGLOTS_DESCRIPTION: MARK,
        }),
    }
  }
  const { XDG_CONFIG_HOME: config } = host.env
  return {
    file: join(config !== undefined && isAbsolute(config) ? config : join(host.home, '.config'), 'autostart', 'polyglots-serve.desktop'),
    write: text(autostartEntry([...host.program, 'serve'])),
  }
}

function stateOf(file: string): 'none' | 'ours' | 'other' {
  const found = lstatSync(file, { throwIfNoEntry: false })
  if (found === undefined) return 'none'
  if (!found.isFile()) return 'other'
  const bytes = readFileSync(file)
  // A shortcut of Windows has its words in two bytes a letter.
  return bytes.includes(MARK) || bytes.includes(Buffer.from(MARK, 'utf16le')) ? 'ours' : 'other'
}

// What the item starts, and of which version, kept apart because a shortcut of
// Windows is not to be read without Windows. It is there for as long as
// polyglots has not taken the item away itself, so without an item it says
// that somebody else did.
const recordFile = (): string => join(serveDir(), 'login-item.json')

/** Whether all that the item starts is still there, and this version is not newer. */
function isCurrent(version: string): boolean {
  try {
    const { program, version: written } = JSON.parse(readFileSync(recordFile(), 'utf8')) as { program: string[]; version: string }
    return program.length > 0 && program.every((path) => existsSync(path)) && !isNewer(version, written)
  } catch {
    return false
  }
}

const NOT_ADDED = 'polyglots could not add itself to what starts when you sign in.'

export function createLoginItem(host: LoginItemHost = thisComputer()): LoginItem {
  const { file, write } = kindOf(host)
  // A polyglots with a home of its own is most often one that somebody tries
  // out. Its settings are not those that the item of the person's usual one
  // goes by, and that item is the only one there can be.
  const isApart = (host.env.POLYGLOTS_HOME ?? '') !== ''

  async function make(): Promise<void> {
    // No system lets a line of its file have one, and a second line would be
    // another instruction.
    if (host.program.some((path) => /[\u0000-\u001f\u007f]/.test(path))) throw new ApiError(500, `${NOT_ADDED} The folder that it is in has a name that cannot be written there.`)
    if (stateOf(file) === 'other') throw new ApiError(409, `${NOT_ADDED} There is a file in its place that is not from polyglots: ${file}`)
    mkdirSync(dirname(file), { recursive: true })
    await write(file)
    if (stateOf(file) !== 'ours') throw new Error('it is not there')
    mkdirSync(serveDir(), { recursive: true })
    writeFileSync(recordFile(), JSON.stringify({ program: host.program, version: host.version }), { mode: 0o600 })
  }

  function remove(): void {
    if (stateOf(file) === 'ours') rmSync(file, { force: true })
    rmSync(recordFile(), { force: true })
  }

  /** What a system says is for no reader of the page, but where it went wrong is. */
  async function inWords(work: () => void | Promise<void>, words: string): Promise<void> {
    try {
      await work()
    } catch (err) {
      if (err instanceof ApiError) throw err
      throw Object.assign(new ApiError(500, `${words} It is this file: ${file}`), { cause: err })
    }
  }
  const add = (): Promise<void> => inWords(make, NOT_ADDED)
  const takeAway = (): Promise<void> => inWords(remove, 'polyglots could not take itself away from what starts when you sign in.')

  return {
    isOn: () => !isApart && stateOf(file) === 'ours',
    async set(isOn) {
      if (isApart) {
        if (isOn) throw new ApiError(409, 'This polyglots keeps its settings in a folder that POLYGLOTS_HOME names, and one that starts when you sign in would not know of it.')
        return
      }
      if (isOn && host.isFromSource) throw new ApiError(409, `${NOT_ADDED} This one runs from its source code. Switch it on in a polyglots that is installed.`)
      await (isOn ? add() : takeAway())
    },
    async reconcile(isWanted) {
      if (isApart || host.isFromSource) return isWanted
      const state = stateOf(file)
      if (!isWanted) {
        if (state === 'ours') await takeAway()
        return false
      }
      if (state === 'none' && existsSync(recordFile())) {
        rmSync(recordFile(), { force: true })
        return false
      }
      if (state !== 'ours' || !isCurrent(host.version)) await add()
      return true
    },
  }
}
