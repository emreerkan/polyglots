import { randomBytes } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

// As many as Linux follows.
const MOST_LINKS = 40

/**
 * The file that a path leads to, through every symbolic link, or the path as it
 * is when it is no link.
 *
 * realpath alone will not do: it fails on a link to a file that does not exist
 * yet, which is what somebody has who made the link before the first save.
 */
export function linkTarget(path: string): string {
  let at = path
  for (let n = 0; n < MOST_LINKS; n++) {
    if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink() !== true) return at
    // A relative link counts from the folder that holds it, which can be
    // reached through a link of its own.
    at = resolve(realpathSync(dirname(at)), readlinkSync(at))
  }
  throw new Error(`${path} goes through too many links`)
}

/**
 * Writes a file whole or not at all: beside it first, and then renamed over it,
 * so a crash or a full disk leaves the old text rather than half of the new.
 *
 * A rename replaces a link and not the file behind it. People keep their
 * settings in a dotfiles folder and link to them, and one saved setting used to
 * cut that link without a word: polyglots read a file of its own from then on,
 * and the one in the folder stayed as it was. So links are followed first.
 *
 * The file keeps its rights, unless `mode` gives others.
 */
export function replaceFile(path: string, text: string, opts: { mode?: number } = {}): void {
  mkdirSync(dirname(path), { recursive: true })
  const target = linkTarget(path)
  // Starts with a dot and ends in .tmp, so no listing of templates or rules
  // takes it for one. Never a name that can be known before: the folder behind
  // a link can be one that others write to.
  const tmp = join(dirname(target), `.${basename(target)}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    const mode = opts.mode ?? statSync(target, { throwIfNoEntry: false })?.mode
    writeFileSync(tmp, text, { flag: 'wx', ...(mode === undefined ? {} : { mode: mode & 0o777 }) })
    // Once more, since the umask takes rights away from a new file.
    if (mode !== undefined) chmodSync(tmp, mode & 0o777)
    renameSync(tmp, target)
  } catch (error) {
    rmSync(tmp, { force: true })
    if (target === path) throw error
    throw new Error(`${path} is a link to ${target}, which could not be written: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}
