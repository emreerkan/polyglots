import { defaultCommands, type TuiCommands } from '../tui/command-list.js'
import { VERSION } from '../version.js'
import { createBusy, type Busy } from './busy.js'
import { createChanges, type Changes } from './changes.js'
import type { JobManager } from './jobs.js'
import { readConfig } from './safe-config.js'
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
  /** The folder for uploads and results, made when it is not there. Throws when there can be none. */
  workingFolder(): string
  /**
   * Has the web interface start when the person signs in to the computer, or
   * not. Called before the setting is saved, so one that throws leaves the
   * switch as it was. It does nothing yet: the login item belongs to the
   * installed-app workstream of #110, and this is where it goes. That one also
   * has to look at the setting when the server starts: a yes that was saved
   * before there was a login item has none, and nothing else would write it.
   */
  setStartAtSignIn(isOn: boolean): Promise<void>
  version: string
}

export function defaultServices(own: Pick<Services, 'jobs' | 'sessions'>): Services {
  // Asked each time, since the settings can change while the server runs.
  const folder = (): string => workingFolder(readConfig(defaultCommands))
  return { ...defaultCommands, ...own, files: createServedFiles(folder), changes: createChanges(), busy: createBusy(), workingFolder: folder, setStartAtSignIn: async () => {}, version: VERSION }
}
