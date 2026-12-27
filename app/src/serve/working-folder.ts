import { randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readdirSync, realpathSync, renameSync, statSync, type Stats } from 'node:fs'
import { basename, isAbsolute, join, parse, relative, sep } from 'node:path'
import { fetchOutDir } from '../commands/fetch.js'
import { visibleDir } from '../paths.js'
import type { PolyglotsConfig } from '../types.js'
import type { FileInfo } from './api-types.js'
import { ApiError } from './router.js'

// The one folder whose files the page can use, and the ids it names them by.
//
// The page never sends a path. It sends an id that this server gave out, so
// nothing it could be made to send opens a file that was not meant for it.

/** The folder for uploads and results: the one the settings name, or `polyglots` in the home folder. Made when it is not there. */
export function workingFolder(config: Pick<PolyglotsConfig, 'fetchDir'>): string {
  // A relative one belongs to whatever folder a command runs in. The server
  // has no such folder, since any start of it may be the one that is used.
  const dir = fetchOutDir(config, visibleDir())
  try {
    // For its owner alone, as the sign-in page is written there on Linux and
    // refuses a folder that others can write to.
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  } catch (err) {
    throw new Error(`The folder for your files, ${dir}, cannot be used: ${(err as Error).message}`)
  }
  return dir
}

const UPLOAD = /\.(po|pot|tmx|csv)$/i
// Windows opens a device for these, in any folder and with any extension.
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])\s*(\.|$)/i
// A name takes at most 255 bytes, and a review adds to it.
const NAME_BYTES = 200

/** Checks the name of a file that is to be saved. Throws an ApiError that says what is wrong with it. */
export function checkUploadName(name: string): void {
  if (!UPLOAD.test(name)) throw new ApiError(400, 'Only .po, .pot, .tmx and .csv files can be added.')
  // The last ones are refused on every system: Windows has no such names, `:`
  // names a hidden part of another file there, and the command line reads
  // some of them as a pattern.
  if (/[/\\\p{Cc}<>:"|?*]/u.test(name) || name.startsWith('.') || DEVICE.test(name)) {
    throw new ApiError(400, 'The file has a name that cannot be used. Rename it and add it again.')
  }
  if (Buffer.byteLength(name) > NAME_BYTES) throw new ApiError(400, 'The name of the file is too long. Rename it and add it again.')
}

/**
 * Moves a finished upload to its name, or to `name (2).po` and so on when
 * that is taken, and gives the path. Never replaces a file.
 */
export function moveToFreeName(from: string, dir: string, name: string): string {
  const { name: stem, ext } = parse(name)
  for (let n = 1; ; n++) {
    const path = join(dir, n === 1 ? name : `${stem} (${n})${ext}`)
    try {
      // Made first and then replaced, because a rename alone would replace
      // any file, and a look before it leaves time for one to appear.
      closeSync(openSync(path, 'wx'))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw err
    }
    renameSync(from, path)
    return path
  }
}

export interface ServedFiles {
  /** Gives the page a name for a file. Throws for one that is not in the working folder. */
  issue(path: string): FileInfo
  /** The .po files of the working folder, the newest first. */
  list(): FileInfo[]
  /** The path for an id, checked again. Throws an ApiError for an id that is not known and a file that is not what it was. */
  pathOf(id: unknown): string
}

// native, because it gives the name as the disk has it: on a disk that takes
// no account of case, two spellings are one file.
const realPath = (path: string): string => realpathSync.native(path)

function isInside(dir: string, path: string): boolean {
  const way = relative(dir, path)
  return way !== '' && way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way)
}

/** The ids are random and in memory only, so they are worth nothing after this server. */
export function createServedFiles(folder: () => string): ServedFiles {
  // Real paths both, so one file has one id however often it is listed.
  const paths = new Map<string, string>()
  const ids = new Map<string, string>()

  function issueIn(root: string, path: string): FileInfo {
    const real = realPath(path)
    if (!isInside(root, real)) throw new ApiError(403, 'The file is not in the folder for your files.')
    const stats = statSync(real)
    if (!stats.isFile()) throw new ApiError(403, 'This is not a file.')
    let id = ids.get(real)
    if (id === undefined) {
      id = randomBytes(16).toString('base64url')
      ids.set(real, id)
      paths.set(id, real)
    }
    return infoOf(id, path, stats)
  }

  const infoOf = (id: string, path: string, stats: Stats): FileInfo => ({ id, name: basename(path), size: stats.size, modifiedAt: stats.mtimeMs })

  return {
    issue: (path) => issueIn(realPath(folder()), path),

    list() {
      const root = realPath(folder())
      const files: FileInfo[] = []
      for (const name of readdirSync(root)) {
        if (!/\.po$/i.test(name) || name.startsWith('.')) continue
        try {
          files.push(issueIn(root, join(root, name)))
        } catch {
          // A folder with such a name, a link that leads out, or a file that
          // went away just now. None of them can be used, so none is shown.
        }
      }
      return files.sort((a, b) => b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name))
    },

    pathOf(id) {
      const path = typeof id === 'string' ? paths.get(id) : undefined
      if (path === undefined) throw new ApiError(404, 'No such file. Choose it again.')
      let now: string
      try {
        now = realPath(path)
        if (!statSync(now).isFile()) throw new Error('not a file')
      } catch {
        throw new ApiError(404, 'The file is no longer there.')
      }
      // It was inside the folder with every link resolved, so while it still
      // resolves to itself it is.
      if (now !== path) throw new ApiError(403, 'The file now leads somewhere else, so it is not opened.')
      return path
    },
  }
}
