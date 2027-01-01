import { createAgentModels, type AgentModels } from '../agent/models.js'
import { hasRunWith } from '../jobs/runs.js'
import type { PolyglotsConfig, ReviewProvider } from '../types.js'
import { defaultCommands, type TuiCommands } from '../tui/command-list.js'
import { glossaryRows } from '../tui/setup.js'
import type { Locale } from '../types.js'
import { checkForUpdate, updateCheckEnabled } from '../update/index.js'
import { BUILD, RUNS_FROM_SOURCE, type Build } from '../version.js'
import { createBusy, type Busy } from './busy.js'
import { createChanges, type Changes } from './changes.js'
import { fetchMemoryApart } from './fetch-memory.js'
import type { JobManager } from './jobs.js'
import { createLoginItem } from './login-item.js'
import { installedVersion } from './new-version.js'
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
   * not: src/serve/login-item.ts. Called before the setting is saved, so one
   * that throws leaves the switch as it was.
   */
  setStartAtSignIn(isOn: boolean): Promise<void>
  // Which models each agent has. Of the server alone: the terminal app has no such list.
  agentModels: AgentModels
  /** A newer version that npm has, asked for once a day. Undefined when there is none or the person does not want to know. */
  newerVersion(): Promise<string | undefined>
  /** A newer version that is installed in the place of this one, which goes on with what it has loaded: src/serve/new-version.ts. */
  installedVersion(): Build | undefined
  /**
   * Starts that version on the port of this server, in a process of its own.
   * It asks this one to stop, as every `polyglots serve` of another version
   * does, so one that cannot start leaves this one as it is. The promise is
   * over when that process is, which is never when it has taken over.
   */
  startInstalled(): Promise<{ code: number; said: string }>
  /** Whether this installation has reviewed with an agent before. */
  hasRunWith(provider: ReviewProvider): boolean | 'unknown'
  version: string
  /** Which build of it, for a page that shows the version and for a later build that takes over. */
  build: Omit<Build, 'version'>
}

/** As at the end of a command, by the same setting and the same variables. */
export async function newerVersion(config: () => Pick<PolyglotsConfig, 'updateCheck'>, env: NodeJS.ProcessEnv = process.env, ask: () => Promise<string | undefined> = checkForUpdate): Promise<string | undefined> {
  let isWanted = false
  try {
    isWanted = updateCheckEnabled(config(), env)
  } catch {
    // A file that cannot be read may say no.
  }
  return isWanted ? ask() : undefined
}

export function defaultServices(own: Pick<Services, 'jobs' | 'sessions' | 'onError' | 'startInstalled'>): Services {
  // Asked each time, since the settings can change while the server runs.
  const folder = (): string => workingFolder(readConfig(defaultCommands))
  return { ...defaultCommands, ...own, runTmFetch: fetchMemoryApart, files: createServedFiles(folder), changes: createChanges(), busy: createBusy(), workingFolder: folder, showInFolder: (path, file) => showInFolder(path, file), setStartAtSignIn: (isOn) => createLoginItem().set(isOn), newerVersion: () => newerVersion(defaultCommands.loadConfig), installedVersion: () => (RUNS_FROM_SOURCE ? undefined : installedVersion()), termCount: (locale) => glossaryRows(locale).length, agentModels: createAgentModels(), hasRunWith: (provider) => hasRunWith(provider), version: BUILD.version, build: BUILD }
}
