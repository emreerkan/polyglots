import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { hasScreen, openInBrowser, OPENER_OPTIONS, spawnProcess, type OpenOptions } from '../stats/server.js'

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

// The answer of another program becomes part of a path.
const ENTRY_NAME = /^[A-Za-z0-9._-]+\.desktop$/

export type Ask = (command: string, args: string[], env: NodeJS.ProcessEnv) => Promise<string | undefined>

export interface OpenPageOptions extends OpenOptions {
  ask?: Ask
  launchMs?: number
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

const findEntry = (name: string, env: NodeJS.ProcessEnv): string | undefined =>
  entryFolders(env)
    .map((dir) => join(dir, name))
    .find((file) => {
      try {
        return statSync(file).isFile()
      } catch {
        return false
      }
    })

/**
 * Starts the browser of a desktop entry. gio, because xdg-open uses it too,
 * while gtk-launch comes with GTK and can be missing. Its end is waited for,
 * since it starts just as well for an entry that it then cannot launch.
 */
function launch(entry: string, address: string, opts: OpenPageOptions): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = (opts.spawn ?? spawnProcess)('gio', ['launch', entry, address], OPENER_OPTIONS)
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

/**
 * Opens the address of a page in the default browser, with the answer that
 * openInBrowser gives. Every program that is started gets the address as an
 * argument, which `ps` shows to all users of the computer.
 */
export async function openPage(address: string, opts: OpenPageOptions = {}): Promise<boolean> {
  const env = opts.env ?? process.env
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
