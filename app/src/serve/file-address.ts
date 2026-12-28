import { realpathSync } from 'node:fs'
import { dirname, isAbsolute, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { visibleDir } from '../paths.js'

/**
 * A file or a folder as an address, for the program that opens a browser.
 * Windows opens through its shell, where a space or an & in a path would end
 * the path. The first is escaped in any address, the second only here.
 */
export const fileAddress = (path: string): string => pathToFileURL(path).href.replaceAll('&', '%26')

// Folders that macOS shows as one file. To open one of the first is to start
// it, and the others open the program that installs or runs what is in them.
const BUNDLE = /\.(app|bundle|framework|pkg|mpkg|prefPane|workflow|action|xpc|appex|service|saver|plugin|kext|component|scptd)$/i

const realPath = (path: string): string => {
  try {
    return realpathSync.native(path)
  } catch {
    // Not there: then there is no link to see through either.
    return path
  }
}

/**
 * Whether the folder is a program, or in one, so that it must not be given to
 * what opens folders. Seen through links. Below the home folder only the names
 * from there on count, since that one is called what its owner is called.
 */
export function isInBundle(path: string): boolean {
  const real = realPath(path)
  const below = relative(realPath(dirname(visibleDir())), real)
  const isBelow = below !== '..' && !below.startsWith(`..${sep}`) && !isAbsolute(below)
  return (isBelow ? below : real).split(sep).some((name) => BUNDLE.test(name))
}
