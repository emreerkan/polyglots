import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { signInDir } from '../paths.js'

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
}

/**
 * Opens the address in the browser by way of a file. The file stays in every
 * case, for a person to open by hand, and the server on that port removes it
 * (sweepSignInPages): the command that wrote it has often ended long before
 * the browser reads it.
 */
export async function openSignInPage(url: string, openBrowser: (file: string) => Promise<boolean>): Promise<SignInPage> {
  mkdirSync(signInDir(), { recursive: true })
  const file = join(signInDir(), `sign-in-${new URL(url).port}-${randomBytes(8).toString('hex')}.html`)
  // wx, so a link that somebody left under the name is not written through.
  writeFileSync(
    file,
    `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${url}"><title>polyglots</title><p><a href="${url}">Open polyglots</a></p>\n`,
    { mode: 0o600, flag: 'wx' },
  )
  return { file, opened: await openBrowser(file).catch(() => false) }
}

// Best effort, for each file by itself: one that stays holds a code nobody
// takes any more, and must not keep the others there.
function removePages(port: number, olderThanMs: number): void {
  let names: string[]
  try {
    names = readdirSync(signInDir())
  } catch {
    // No page was ever written.
    return
  }
  for (const name of names) {
    if (!pageName(port).test(name)) continue
    const file = join(signInDir(), name)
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
