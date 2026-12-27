import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serveDir, signInDir } from '../paths.js'
import { openToOthers } from './session.js'

// How the browser gets the address that signs a page in. The address holds a
// one-time code, and the program that opens a browser takes what to open as
// an argument, which `ps` shows to every user of the computer: one of them
// could use the code before the browser has. So the browser is given a file
// that only this person can read, and the file sends it on.

// As long as the code is good.
const KEEP_MS = 60_000
const LOOK_EVERY_MS = 15_000

// The whole name and not its start alone: on Linux the folder holds the
// person's own files.
const pageName = (port: number): RegExp => new RegExp(`^sign-in-${port}-[0-9a-f]{16}\\.html$`)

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

/** The folder to write a page in, made for its owner alone when it is not there. */
function pageFolder(): { dir: string; note?: string } {
  const wanted = signInDir()
  // On Linux the folder is in the person's home folder, where they can have
  // something else under the name.
  const taken = wanted !== serveDir() && !isFolder(wanted) && exists(wanted)
  const dir = taken ? serveDir() : wanted
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  // Whoever can write to the folder can put a page of their own in the place
  // of this one, whatever the mode of the file is. The folder may be the
  // person's own, shared on purpose, so it is not changed here.
  if (process.platform !== 'win32' && (statSync(dir).mode & 0o022) !== 0) {
    throw new Error(`Other users can write to ${dir}, so the sign-in page is not safe there. Take that right away, for example with: chmod go-w '${dir}'`)
  }
  if (!taken) return { dir }
  return { dir, note: `${wanted} is not a folder, so the sign-in page is in ${dir}. A browser from Snap or Flatpak may not be able to read it there.` }
}

/**
 * Opens the address in the browser by way of a file. The file stays in every
 * case, for a person to open by hand, and the server on that port removes it
 * (sweepSignInPages): the command that wrote it has often ended long before
 * the browser reads it.
 */
export async function openSignInPage(url: string, openBrowser: (file: string) => Promise<boolean>): Promise<SignInPage> {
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
  return { file, opened: await openBrowser(file).catch(() => false), ...(note === undefined ? {} : { note }) }
}

// Best effort, for each file by itself: one that stays holds a code nobody
// takes any more, and must not keep the others there.
function removePages(port: number, olderThanMs: number): void {
  // Both, since a page goes to the second when the first is not a folder.
  for (const dir of new Set([signInDir(), serveDir()])) removePagesIn(dir, port, olderThanMs)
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
  const timer = setInterval(() => removePages(port, KEEP_MS), LOOK_EVERY_MS)
  timer.unref()
  return () => {
    clearInterval(timer)
    removePages(port, 0)
  }
}
