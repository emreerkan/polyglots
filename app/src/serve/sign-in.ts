import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serveDir } from '../paths.js'

// How the browser gets the address that signs a page in. The address holds a
// one-time code, and the program that opens a browser takes what to open as
// an argument, which `ps` shows to every user of the computer: one of them
// could use the code before the browser has. So the browser is given a file
// that only this person can read, and the file sends it on.

// As long as the code is good.
const KEEP_MS = 60_000
const LOOK_EVERY_MS = 15_000

const nameStart = (port: number | string): string => `sign-in-${port}-`

/**
 * Opens the address in the browser by way of a file. False when no browser
 * opened, and the file is gone again then. Otherwise the server on that port
 * removes it (sweepSignInPages): the command that wrote it has often ended
 * long before the browser reads it.
 */
export async function openSignInPage(url: string, openBrowser: (file: string) => Promise<boolean>): Promise<boolean> {
  mkdirSync(serveDir(), { recursive: true })
  const file = join(serveDir(), `${nameStart(new URL(url).port)}${randomBytes(8).toString('hex')}.html`)
  // wx, so a link that somebody left under the name is not written through.
  writeFileSync(
    file,
    `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${url}"><title>polyglots</title><p><a href="${url}">Open polyglots</a></p>\n`,
    { mode: 0o600, flag: 'wx' },
  )
  let opened = false
  try {
    opened = await openBrowser(file)
    return opened
  } finally {
    if (!opened) rmSync(file, { force: true })
  }
}

// Best effort: a file that stays holds a code nobody takes any more.
function removePages(port: number, olderThanMs: number): void {
  try {
    for (const name of readdirSync(serveDir())) {
      if (!name.startsWith(nameStart(port))) continue
      const file = join(serveDir(), name)
      // Either way round, so a clock set back does not keep one for hours.
      if (Math.abs(Date.now() - statSync(file).mtimeMs) >= olderThanMs) rmSync(file, { force: true })
    }
  } catch {
    // ignored: see above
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
