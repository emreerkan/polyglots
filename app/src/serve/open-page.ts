import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { hasScreen, openInBrowser, OPENER_OPTIONS, spawnProcess, startOpener, type OpenOptions } from '../stats/server.js'

// Opens a page in the browser, also when the page is a file.
//
// On Linux xdg-open goes by the type of a file, and the program for text/html
// need not be a browser: on Ubuntu with XFCE it was the text editor, which
// showed the source of the sign-in page. So there the default browser is
// looked up and started with the file. An http address does not need that,
// since xdg-open gives it to whoever opens http.
//
// Not in openInBrowser itself, which "Show in folder" uses as well: a folder
// is a file address too, and belongs in the file manager.

// Asked in this order. The first can name an entry that is not installed:
// Ubuntu's XFCE says debian-sensible-browser.desktop, which is a helper of
// XFCE's own and no entry. The second names one that is.
const QUESTIONS: Array<[string, string[]]> = [
  ['xdg-settings', ['get', 'default-web-browser']],
  ['xdg-mime', ['query', 'default', 'x-scheme-handler/http']],
]
const ASK_MS = 2_000
// gio ends as soon as it has started the browser.
const LAUNCH_MS = 5_000

/**
 * A browser that a window asks from, and that a page can be opened in. These
 * two, because they install the web interface as an app. Such a window has its
 * storage with its browser, so a sign-in page in another one signs that one in
 * and leaves the window to ask for permission, after every start.
 */
export type AskingBrowser = 'chrome' | 'edge'

// Everything that is started for one of them is written here. What a request
// says only chooses between the two.
const BROWSERS: Record<AskingBrowser, { bundle: string; program: string[]; entries: string[] }> = {
  chrome: {
    bundle: 'com.google.Chrome',
    program: ['Google', 'Chrome', 'Application', 'chrome.exe'],
    entries: ['google-chrome.desktop', 'com.google.Chrome.desktop'],
  },
  edge: {
    bundle: 'com.microsoft.edgemac',
    program: ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
    entries: ['microsoft-edge.desktop', 'com.microsoft.Edge.desktop'],
  },
}

// The answer of another program becomes part of a path.
const ENTRY_NAME = /^[A-Za-z0-9._-]+\.desktop$/

export type Ask = (command: string, args: string[], env: NodeJS.ProcessEnv) => Promise<string | undefined>

export interface OpenPageOptions extends OpenOptions {
  ask?: Ask
  launchMs?: number
  /** Tried before the default browser. */
  browser?: AskingBrowser
}

/** What a program prints, or undefined when it is missing, fails or takes too long. */
export function askDesktop(command: string, args: string[], env: NodeJS.ProcessEnv, timeout = ASK_MS): Promise<string | undefined> {
  return new Promise((resolve) => {
    // execFile closes its end of the output at the time limit, so a program
    // that this one started and that lives on is not waited for either.
    execFile(command, args, { env, timeout, killSignal: 'SIGKILL', encoding: 'utf8' }, (err, stdout) => resolve(err ? undefined : stdout))
  })
}

/** The folders with desktop entries, the person's own first. */
function entryFolders(env: NodeJS.ProcessEnv): string[] {
  const home = env.HOME || homedir()
  const own = env.XDG_DATA_HOME || join(home, '.local', 'share')
  const shared = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':')
  // Snap and Flatpak add theirs to XDG_DATA_DIRS when a session begins, which
  // one that began before they were installed does not have.
  const others = ['/var/lib/snapd/desktop', join(home, '.local', 'share', 'flatpak', 'exports', 'share'), '/var/lib/flatpak/exports/share']
  // The specification has a relative one ignored.
  return [own, ...shared, ...others].filter((dir) => isAbsolute(dir)).map((dir) => join(dir, 'applications'))
}

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

const findEntry = (name: string, env: NodeJS.ProcessEnv): string | undefined =>
  entryFolders(env)
    .map((dir) => join(dir, name))
    .find(isFile)

/**
 * Starts the browser of a desktop entry. gio, because xdg-open uses it too,
 * while gtk-launch comes with GTK and can be missing.
 */
const launch = (entry: string, address: string, opts: OpenPageOptions): Promise<boolean> => startAndWait('gio', ['launch', entry, address], opts)

/**
 * Starts a program that starts the browser. Its end is waited for, since it
 * starts just as well for a browser that it then cannot launch.
 */
function startAndWait(command: string, args: string[], opts: OpenPageOptions): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = (opts.spawn ?? spawnProcess)(command, args, OPENER_OPTIONS)
      // Still there: it has the page, and another opener would open it twice.
      const timer = setTimeout(() => {
        child.unref()
        resolve(true)
      }, opts.launchMs ?? LAUNCH_MS)
      const end = (opened: boolean): void => {
        clearTimeout(timer)
        resolve(opened)
      }
      child.once('exit', (code) => end(code === 0))
      child.once('error', () => end(false))
    } catch {
      resolve(false)
    }
  })
}

/** Opens the address in this browser. False when it is not installed, or does not start. */
async function openIn(browser: AskingBrowser, address: string, opts: OpenPageOptions): Promise<boolean> {
  const env = opts.env ?? process.env
  const { bundle, program, entries } = BROWSERS[browser]
  switch (opts.platform ?? process.platform) {
    case 'darwin':
      return startAndWait('open', ['-b', bundle, address], opts)
    case 'win32': {
      // By its path and not by `start chrome`, which shows a window with an
      // error when there is none. It is the browser itself, and can stay for
      // as long as that is open, so its end is not waited for. Nor is it
      // hidden, as the programs are that only start another.
      const file = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]
        .filter((dir): dir is string => dir !== undefined && isAbsolute(dir))
        .map((dir) => join(dir, ...program))
        .find(isFile)
      const start = opts.spawn ?? spawnProcess
      return file !== undefined && startOpener([file, [address]], { ...opts, spawn: (command, args, options) => start(command, args, { ...options, windowsHide: false }) })
    }
    case 'linux': {
      for (const name of entries) {
        const entry = findEntry(name, env)
        if (entry !== undefined && (await launch(entry, address, opts))) return true
      }
      return false
    }
    default:
      return false
  }
}

/**
 * Opens the address of a page in the browser that is asked for, or else in the
 * default one, with the answer that openInBrowser gives. Every program that is
 * started gets the address as an argument, which `ps` shows to all users of
 * the computer.
 */
export async function openPage(address: string, opts: OpenPageOptions = {}): Promise<boolean> {
  const env = opts.env ?? process.env
  if (opts.browser !== undefined && hasScreen(opts) && (await openIn(opts.browser, address, opts))) return true
  if ((opts.platform ?? process.platform) === 'linux' && address.startsWith('file:') && hasScreen(opts)) {
    const ask = opts.ask ?? askDesktop
    for (const [command, args] of QUESTIONS) {
      const name = (await ask(command, args, env))?.trim() ?? ''
      const entry = ENTRY_NAME.test(name) ? findEntry(name, env) : undefined
      if (entry !== undefined && (await launch(entry, address, opts))) return true
    }
  }
  return openInBrowser(address, opts)
}
