import { realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { visibleDir } from '../paths.js'
import { openInBrowser, startOpener, type OpenOptions } from '../stats/server.js'
import { fileAddress } from './file-address.js'
import { ApiError } from './router.js'
import type { Services } from './services.js'

// "Show in folder".
//
// On macOS an application is a folder, and `open` starts it. So nothing is
// opened there: Finder is asked to select it, which it does with a program as
// with anything else. On Windows and Linux a folder is only ever a folder, but
// a file in its place would be started, so what is shown is looked at first.

// Folders that macOS shows as one file. This is the second line and not the
// first: there are more names than these, and a flag of Finder's makes a
// program of a folder with any name.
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
 * Whether the folder is known by its name as a program, or as in one. Only on
 * macOS: elsewhere x.plugin is a folder like any other. Seen through links. Below the home folder only the names
 * from there on count, since that one is called what its owner is called.
 */
export function isInBundle(path: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'darwin') return false
  const real = realPath(path)
  const below = relative(realPath(dirname(visibleDir())), real)
  const isBelow = below !== '..' && !below.startsWith(`..${sep}`) && !isAbsolute(below)
  return (isBelow ? below : real).split(sep).some((name) => BUNDLE.test(name))
}

/** Throws an ApiError for what is no folder to show. */
export function checkFolder(path: string, platform: NodeJS.Platform = process.platform): void {
  let isFolder: boolean
  try {
    isFolder = statSync(path).isDirectory()
  } catch {
    throw new ApiError(404, 'There is nothing in this folder yet.')
  }
  if (!isFolder) throw new ApiError(403, 'This is not a folder, so it is not opened.')
  if (isInBundle(path, platform)) throw new ApiError(403, 'This folder is a program for your computer, so it is not opened.')
}

/**
 * Shows a folder on the desktop. False when there is none to show it on. With
 * the file in it that is meant, Finder selects that one; the others have no
 * such way that all their desktops know. checkFolder comes before it.
 */
export function showInFolder(folder: string, file?: string, opts: OpenOptions = {}): Promise<boolean> {
  if ((opts.platform ?? process.platform) !== 'darwin') return openInBrowser(fileAddress(folder), opts)
  // The path and no address, which Finder would take for a page. A full one,
  // or one that begins with a dash would be read as a flag.
  return startOpener(['open', ['-R', resolve(file ?? folder)]], opts)
}

/** What each route that shows a folder does. */
export async function reveal(services: Pick<Services, 'showInFolder'>, folder: string, file?: string): Promise<{ opened: boolean }> {
  checkFolder(folder)
  return { opened: await services.showInFolder(folder, file) }
}
