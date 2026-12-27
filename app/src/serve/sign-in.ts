import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { serveDir, signInDir, visibleDir } from '../paths.js'
import { fileAddress } from './file-address.js'
import { openToOthers } from './session.js'

// How the browser gets the address that signs a page in. The address holds a
// one-time code, and the program that opens a browser takes what to open as
// an argument, which `ps` shows to every user of the computer: one of them
// could use the code before the browser has. So the browser is given a file
// that only this person can read, and the file sends it on.

// As long as the code is good.
const KEEP_MS = 60_000
const LOOK_EVERY_MS = 15_000

// The whole name and not its start alone: the folders of earlier versions,
// which are swept too, hold other files, on Linux the person's own.
const pageName = (port: number): RegExp => new RegExp(`^sign-in-${port}-[0-9a-f]{16}\\.html$`)

// Where a page goes when the folder the person sees cannot be used.
const hiddenDir = (): string => join(serveDir(), 'sign-in')

export interface SignInPage {
  // Fit to print: it holds no code.
  file: string
  // Whether the opener says that a browser opened. Not whether it could read
  // the file, which nobody here learns.
  opened: boolean
  // What the person should know about where the file is, when it is not where
  // it belongs.
  note?: string
}

const isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true
const exists = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined

/**
 * Makes the folder for its owner alone, or checks that it still is: whoever
 * can write to it can put a page of their own in the place of ours, whatever
 * the mode of the file is. The folder around it does not matter. Ubuntu makes
 * that one writable by the person's group, and somebody who swaps ours for
 * another through it is not its owner.
 */
function makePrivate(dir: string): void {
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 })
  let isNew = false
  try {
    mkdirSync(dir, { mode: 0o700 })
    isNew = true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
  }
  // lstat, because a link shows the owner and the mode of what it leads to.
  const found = lstatSync(dir)
  const real = found.isDirectory()
  // Windows has neither, and keeps the folder to its owner through the
  // profile folder's own rights.
  const own = process.platform === 'win32' || (found.uid === process.getuid!() && (found.mode & 0o777) === 0o700)
  if (isNew && !own) {
    // The disk keeps no modes, and the next new one would be the same. It is
    // removed, or the next try would find it and ask for its removal.
    rmdirSync(dir)
    throw new Error(`Other users can read ${dir}, and its permissions cannot be changed, so the sign-in page is not safe there. Keep it on a disk that has file permissions.`)
  }
  if (!real || !own) {
    throw new Error(`${dir} is not a folder that only you can use, so the sign-in page is not safe there. Remove it, and polyglots makes a new one.`)
  }
}

/** The folder to write a page in. */
function pageFolder(): { dir: string; note?: string } {
  const wanted = signInDir()
  // On Linux it is inside a folder of the home folder, where the person can
  // have something else under the name.
  const around = dirname(wanted)
  const taken = around !== serveDir() && !isFolder(around) && exists(around)
  const dir = taken ? hiddenDir() : wanted
  makePrivate(dir)
  if (!taken) return { dir }
  return { dir, note: `${around} is not a folder, so the sign-in page is in ${dir}. A browser from Snap or Flatpak may not be able to read it there.` }
}

/**
 * Opens the address in the browser by way of a file, which openBrowser is
 * given as an address too (src/serve/file-address.ts). The file stays in every
 * case, for a person to open by hand, and the server on that port removes it
 * (sweepSignInPages): the command that wrote it has often ended long before
 * the browser reads it.
 */
export async function openSignInPage(url: string, openBrowser: (address: string) => Promise<boolean>): Promise<SignInPage> {
  const { dir, note } = pageFolder()
  const file = join(dir, `sign-in-${new URL(url).port}-${randomBytes(8).toString('hex')}.html`)
  // wx, so a link that somebody left under the name is not written through.
  writeFileSync(
    file,
    `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${url}"><title>polyglots</title><p><a href="${url}">Open polyglots</a></p>\n`,
    { mode: 0o600, flag: 'wx' },
  )
  // A disk that keeps no modes gives the code to every user of the computer.
  if (openToOthers(file)) {
    rmSync(file, { force: true })
    throw new Error(`Other users can read the files in ${dir}, and their permissions cannot be changed, so the sign-in page is not safe there.`)
  }
  return { file, opened: await openBrowser(fileAddress(file)).catch(() => false), ...(note === undefined ? {} : { note }) }
}

// Best effort, for each file by itself: one that stays holds a code nobody
// takes any more, and must not keep the others there.
function removePages(port: number, olderThanMs: number): void {
  // Both, since a page goes to the second when the first cannot be made.
  for (const dir of new Set([signInDir(), hiddenDir()])) removePagesIn(dir, port, olderThanMs)
}

function removePagesIn(dir: string, port: number, olderThanMs: number): void {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    // No page was ever written.
    return
  }
  for (const name of names) {
    if (!pageName(port).test(name)) continue
    const file = join(dir, name)
    try {
      // Either way round, so a clock set back does not keep one for hours.
      if (Math.abs(Date.now() - statSync(file).mtimeMs) >= olderThanMs) rmSync(file, { force: true })
    } catch {
      // ignored: see above
    }
  }
}

/**
 * Removes the sign-in pages for the server on this port once they are too old
 * to use, those that other commands wrote included, and all of them when the
 * returned function is called at the close. Pages for another port are for
 * another server, which may be running.
 */
export function sweepSignInPages(port: number): () => void {
  removePages(port, 0)
  // Where the pages were before they had a folder of their own.
  for (const dir of [visibleDir(), serveDir()]) removePagesIn(dir, port, 0)
  const timer = setInterval(() => removePages(port, KEEP_MS), LOOK_EVERY_MS)
  timer.unref()
  return () => {
    clearInterval(timer)
    removePages(port, 0)
  }
}
