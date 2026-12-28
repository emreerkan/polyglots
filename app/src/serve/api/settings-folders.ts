import { randomBytes } from 'node:crypto'
import { accessSync, constants, readdirSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { coerceConfigValue } from '../../cli/config-values.js'
import { visibleDir } from '../../paths.js'
import type { FilesFolder, FolderList, FolderRequest } from '../api-types.js'
import { isInBundle } from '../file-address.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { readConfig, unsetInConfig } from '../safe-config.js'
import type { Services } from '../services.js'
import { workingFolder } from '../working-folder.js'

// Owner: Settings and About.
// Which folder the files are in.
//
// The setting is a path, and the page sends no path: what it could be made to
// send would decide where uploads are written. So the person walks through
// their folders, each of which the server lists under an id, and chooses one of
// those. The walk begins at the home folder and does not leave it. A folder
// elsewhere, on another disk for one, can still be set by the command, and is
// shown here like any other.

// By the paths, and for as long as the server runs, like the ids of the files.
// No folder of one server means anything to another, which the random ids see to.
const paths = new Map<string, string>()
const ids = new Map<string, string>()

// What a list has at most. Nobody looks through more, and each gets an id.
const MOST = 500

// What the system and other programs keep in the home folder: Library on
// macOS, AppData and the two names it had before on Windows, snap on Ubuntu.
// Files put there are lost to the person, and macOS asks whether polyglots may
// look into parts of Library. Only the ones directly in the home folder.
const OF_THE_SYSTEM = new Set(['library', 'appdata', 'application data', 'local settings', 'snap'])

function idOf(path: string): string {
  let id = ids.get(path)
  if (id === undefined) {
    id = randomBytes(16).toString('base64url')
    ids.set(path, id)
    paths.set(id, path)
  }
  return id
}

/** The folder that the usual one is in, and not os.homedir(), so that a trial run with a home of its own stays in that. */
const homeFolder = (): string => realpathSync.native(dirname(visibleDir()))

function isIn(home: string, path: string): boolean {
  const way = relative(home, path)
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way)
}

/** The path for an id, looked at again: a link can have taken the folder's place since. */
function pathOf(id: unknown): string {
  const path = typeof id === 'string' ? paths.get(id) : undefined
  const gone = new ApiError(404, 'There is no such folder any more. Choose another.')
  if (path === undefined) throw gone
  try {
    if (realpathSync.native(path) !== path || !statSync(path).isDirectory() || !isIn(homeFolder(), path) || isInBundle(path)) throw gone
  } catch {
    throw gone
  }
  return path
}

function list({ query }: RequestContext): FolderList {
  const home = homeFolder()
  const asked = query.get('in')
  const path = asked === null ? home : pathOf(asked)
  const isOffered = (name: string): boolean => !name.startsWith('.') && !isInBundle(join(path, name)) && !(path === home && OF_THE_SYSTEM.has(name.toLowerCase()))
  let names: string[]
  try {
    // A link is no folder here. It can lead anywhere, and to where it leads
    // there is another way when that is in the home folder.
    names = readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory() && isOffered(entry.name)).map(({ name }) => name)
  } catch {
    throw new ApiError(403, `${basename(path)} cannot be opened. Your computer does not let polyglots look into it.`)
  }
  return {
    id: idOf(path),
    path,
    ...(path === home ? {} : { parent: idOf(dirname(path)) }),
    ...(names.length > MOST ? { isCut: true } : {}),
    folders: names.sort((a, b) => a.localeCompare(b)).slice(0, MOST).map((name) => ({ id: idOf(join(path, name)), name })),
  }
}

function current(services: Services): FilesFolder {
  const config = readConfig(services)
  // By the setting and not by the path: the usual folder can be chosen too.
  return { path: services.workingFolder(), isDefault: (config.fetchDir?.trim() ?? '') === '' }
}

function choose({ body, services }: RequestContext): FilesFolder {
  // Before the change, whose own words for a broken config are not for the page.
  readConfig(services)
  const path = pathOf((body as Partial<FolderRequest> | null | undefined)?.id)
  // The config trims what it holds, and a folder may end in a space. The files
  // would go into another one.
  const fetchDir = coerceConfigValue('fetchDir', path) as string
  if (fetchDir !== path) throw new ApiError(400, 'The name of this folder begins or ends with a space. Rename it, or choose another.')
  try {
    accessSync(workingFolder({ fetchDir }), constants.R_OK | constants.W_OK)
  } catch {
    throw new ApiError(400, `Nothing can be saved in ${basename(path)}. Choose another folder.`)
  }
  services.saveConfig({ fetchDir })
  services.changes.tell('settings')
  return current(services)
}

export const routes: Route[] = [
  { method: 'GET', path: '/api/settings/folder', handler: ({ services }): FilesFolder => current(services) },
  { method: 'GET', path: '/api/settings/folders', handler: list },
  { method: 'PUT', path: '/api/settings/folder', handler: choose },
  {
    method: 'DELETE',
    path: '/api/settings/folder',
    handler: ({ services }): FilesFolder => {
      unsetInConfig(services, 'fetchDir')
      services.changes.tell('settings')
      return current(services)
    },
  },
]
