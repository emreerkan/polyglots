import { createAgentModels, type AgentModels } from '../agent/models.js'
import { hasRunWith } from '../jobs/runs.js'
import type { ReviewProvider } from '../types.js'
import { defaultCommands, type TuiCommands } from '../tui/command-list.js'
import { glossaryRows } from '../tui/setup.js'
import type { Locale } from '../types.js'
import { VERSION } from '../version.js'
import { createBusy, type Busy } from './busy.js'
import { createChanges, type Changes } from './changes.js'
import { fetchMemoryApart } from './fetch-memory.js'
import type { JobManager } from './jobs.js'
import { showInFolder } from './reveal.js'
import { readConfig } from './safe-config.js'
import type { Sessions } from './session.js'
import { createServedFiles, workingFolder, type ServedFiles } from './working-folder.js'

/** What the routes work with, handed to every handler: all that the terminal app can do, and what only the server has. */
export type Services = TuiCommands & {
  jobs: JobManager
  sessions: Sessions
  // The only way from a file id to a path.
  files: ServedFiles
  /** How many terms a review goes by. glossaryCount counts a changed one twice, which is good for "some or none" and not for a number to show. */
  termCount(locale: Locale): number
  // For a handler that changed the setup or the settings.
  changes: Changes
  // For a handler whose work takes long and must not be cut off.
  busy: Busy
  /** For a fault that no request waits for: it goes where the server's own do. Never with a secret, a code or an address that signs in. */
  onError(err: Error): void
  /** The folder for uploads and results, made when it is not there. Throws when there can be none. */
  workingFolder(): string
  /** Shows a folder on the desktop, or a file in it, and starts nothing by that: src/serve/reveal.ts. False when there is no desktop. */
  showInFolder(folder: string, file?: string): Promise<boolean>
  /**
   * Has the web interface start when the person signs in to the computer, or
   * not. Called before the setting is saved, so one that throws leaves the
   * switch as it was. It does nothing yet: the login item belongs to the
   * installed-app workstream of #110, and this is where it goes. That one also
   * has to look at the setting when the server starts: a yes that was saved
   * before there was a login item has none, and nothing else would write it.
   */
  setStartAtSignIn(isOn: boolean): Promise<void>
  // Which models each agent has. Of the server alone: the terminal app has no such list.
  agentModels: AgentModels
  /** Whether this installation has reviewed with an agent before. */
  hasRunWith(provider: ReviewProvider): boolean | 'unknown'
  version: string
}

export function defaultServices(own: Pick<Services, 'jobs' | 'sessions' | 'onError'>): Services {
  // Asked each time, since the settings can change while the server runs.
  const folder = (): string => workingFolder(readConfig(defaultCommands))
  return { ...defaultCommands, ...own, runTmFetch: fetchMemoryApart, files: createServedFiles(folder), changes: createChanges(), busy: createBusy(), workingFolder: folder, showInFolder: (path, file) => showInFolder(path, file), setStartAtSignIn: async () => {}, termCount: (locale) => glossaryRows(locale).length, agentModels: createAgentModels(), hasRunWith: (provider) => hasRunWith(provider), version: VERSION }
}
