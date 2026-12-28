import { defaultCommands, type TuiCommands } from '../tui/command-list.js'
import { VERSION } from '../version.js'
import { createBusy, type Busy } from './busy.js'
import { createChanges, type Changes } from './changes.js'
import type { JobManager } from './jobs.js'
import type { Sessions } from './session.js'
import { createServedFiles, workingFolder, type ServedFiles } from './working-folder.js'

/** What the routes work with, handed to every handler: all that the terminal app can do, and what only the server has. */
export type Services = TuiCommands & {
  jobs: JobManager
  sessions: Sessions
  // The only way from a file id to a path.
  files: ServedFiles
  // For a handler that changed the setup or the settings.
  changes: Changes
  // For a handler whose work takes long and must not be cut off.
  busy: Busy
  /** For a fault that no request waits for: it goes where the server's own do. Never with a secret, a code or an address that signs in. */
  onError(err: Error): void
  /** The folder for uploads and results, made when it is not there. Throws when there can be none. */
  workingFolder(): string
  version: string
}

export function defaultServices(own: Pick<Services, 'jobs' | 'sessions' | 'onError'>): Services {
  // Asked each time, since the settings can change while the server runs.
  const folder = (): string => workingFolder(defaultCommands.loadConfig())
  return { ...defaultCommands, ...own, files: createServedFiles(folder), changes: createChanges(), busy: createBusy(), workingFolder: folder, version: VERSION }
}
