import { createContext, useContext, useState } from 'react'
import { defaultExec, discoverAgents } from '../agent/discover.js'
import { checkConfigured, type ProviderCheck } from '../agent/agy-check.js'
import { homedir } from 'node:os'
import { antigravityPlan, type AntigravityPlan } from '../agent/antigravity-setup.js'
import { connectAgent, type ConnectOptions, type ConnectResult } from '../agent/connect.js'
import { serverLaunch } from '../mcp/config.js'
import { checkLocalModel, discoverModels } from '../draft/discover.js'
import { fetchProjects, resolveProjects } from '../commands/fetch.js'
import { createProjectSearch, type ProjectSearch } from '../commands/project-search.js'
import { loadProjectList } from '../data/project-list.js'
import { httpGet } from '../wporg/http.js'
import { applyGlossarySync, previewGlossarySync, syncGlossary } from '../commands/glossary-sync.js'
import { exportTm } from '../commands/tm-export.js'
import { importTmx } from '../commands/tm-import.js'
import { reviewFile } from '../commands/review.js'
import { planRulesFetch, writeRulesFetch } from '../commands/rules-fetch.js'
import { planTmFetch, runTmFetch } from '../commands/tm-fetch.js'
import { dataClient, type DataClient } from '../data/download.js'
import { splitPo } from '../commands/split.js'
import { writeStats } from '../commands/stats.js'
import { startGlossaryEditor } from '../glossary/editor/server.js'
import { translateFile } from '../commands/translate.js'
import { openJobsDb } from '../jobs/db.js'
import { localeDataCounts, removeLocaleData } from '../locale-data.js'
import { runningRunCount, stopOwnRuns } from '../jobs/runs.js'
import { sendReport, type SendResult } from '../report/send.js'
import { DEFAULT_CONFIG, loadConfig, saveConfig, unsetConfig, loadSecrets, saveSecret } from '../config.js'
import type { Locale, PolyglotsConfig, ReviewEvent, ReviewProvider, ReviewSummary } from '../types.js'
import { glossaryCount, hasLocaleRules, localeConfigured, memoryCount } from './setup.js'
import { copyToClipboard } from './clipboard.js'
import { loadTuiState, saveTuiState } from './state.js'
import { openInBrowser, startStatsServer, type StartStatsServer } from './stats-server.js'

export type ReviewFile = typeof reviewFile
export type ReviewFileOptions = Parameters<ReviewFile>[0]

export interface TuiCommands {
  translateFile: typeof translateFile
  importTmx: typeof importTmx
  exportTm: typeof exportTm
  syncGlossary: typeof syncGlossary
  // Home's sync of a stale glossary, in two steps so what it removes can be
  // shown, and so an automatic sync can stop between them.
  previewGlossarySync: typeof previewGlossarySync
  applyGlossarySync: typeof applyGlossarySync
  reviewFile: typeof reviewFile
  splitPo: typeof splitPo
  writeStats: typeof writeStats
  resolveProjects: typeof resolveProjects
  fetchProjects: typeof fetchProjects
  // Fetch's search by name. One object for the life of the app, since it keeps
  // the answers it has had.
  projectSearch: ProjectSearch
  loadConfig: typeof loadConfig
  saveConfig: typeof saveConfig
  unsetConfig: typeof unsetConfig
  loadSecrets: typeof loadSecrets
  saveSecret: typeof saveSecret
  discoverAgents: typeof discoverAgents
  discoverModels: typeof discoverModels
  checkLocalModel: typeof checkLocalModel
  loadTuiState: typeof loadTuiState
  saveTuiState: typeof saveTuiState
  glossaryCount: (locale: Locale) => number | undefined
  hasLocaleRules: typeof hasLocaleRules
  localeConfigured: typeof localeConfigured
  memoryCount: (locale: Locale) => number | undefined
  // polyglots-data: the manifest and verified downloads, and the two fetches
  // built on them. Handed in like every other command so the screens can be
  // driven without a socket, and so the website's TUI demos must fake them.
  dataClient: DataClient
  planRulesFetch: typeof planRulesFetch
  writeRulesFetch: typeof writeRulesFetch
  planTmFetch: typeof planTmFetch
  runTmFetch: typeof runTmFetch
  startStatsServer: StartStatsServer
  // The glossary editor's server, which the Edit glossary screen owns for as
  // long as it is open. Handed in so no test, and no website demo, listens.
  startGlossaryEditor: typeof startGlossaryEditor
  openInBrowser: typeof openInBrowser
  // Ends this process's in-flight runs as stopped; returns how many.
  stopOwnRuns: () => number
  // Runs in flight in any process, this one's included: the automatic
  // glossary sync holds off while one is going, since the sync moves the
  // verdict cache's key under a run that is reading it.
  // 'unknown' when jobs.db is there and cannot be read; callers treat it as
  // a run going, since a wrong "none" is the costly answer.
  liveRunCount: () => number | 'unknown'
  // What polyglots keeps for one locale, and the delete of it, for ctrl+d in
  // the locale picker. Handed in so no test, and no website demo, counts or
  // deletes in the real databases. The refusals are the picker's.
  localeDataCounts: typeof localeDataCounts
  removeLocaleData: typeof removeLocaleData
  // Asks the configured provider whether it can take a batch: antigravity's
  // sign-in and quota, codex's sign-in and model. The app calls it only while
  // one of the two is the provider, and reads the config fresh each time,
  // since the provider and codex's model can change while the app is open.
  checkProvider: () => Promise<ProviderCheck>
  // Posts an encoded problem report. Handed in so no test, and no website
  // demo, reaches the reports endpoint.
  sendReport: (body: Buffer) => Promise<SendResult>
  // What antigravity still needs, and the install, sign-in and connection of
  // any agent, for the wizard's AI step and the agents screen. Handed in so no
  // test, and no website demo, reads a ~/.gemini, runs an installer or opens
  // a sign-in.
  antigravityPlan: () => AntigravityPlan
  connectAgent: (provider: ReviewProvider, opts: ConnectOptions) => Promise<ConnectResult>
  copyText: (text: string) => boolean
}

export const defaultCommands: TuiCommands = {
  translateFile,
  importTmx,
  exportTm,
  syncGlossary,
  previewGlossarySync,
  applyGlossarySync,
  reviewFile,
  splitPo,
  writeStats,
  resolveProjects,
  fetchProjects,
  projectSearch: createProjectSearch({ http: httpGet, loadList: () => loadProjectList(dataClient) }),
  loadConfig,
  saveConfig,
  unsetConfig,
  loadSecrets,
  saveSecret,
  discoverAgents,
  discoverModels,
  checkLocalModel,
  loadTuiState,
  saveTuiState,
  glossaryCount: (locale) => glossaryCount(locale),
  hasLocaleRules,
  localeConfigured,
  memoryCount: (locale) => memoryCount(locale),
  dataClient,
  planRulesFetch,
  writeRulesFetch,
  planTmFetch,
  runTmFetch,
  startStatsServer,
  startGlossaryEditor,
  openInBrowser,
  stopOwnRuns: () => {
    const db = openJobsDb()
    try {
      return stopOwnRuns(db)
    } finally {
      db.close()
    }
  },
  // runningRunCount says why only a missing jobs.db reads as no run.
  liveRunCount: () => runningRunCount(),
  localeDataCounts,
  removeLocaleData,
  checkProvider: () => checkConfigured(defaultExec),
  sendReport: (body) => sendReport(fetch, body),
  antigravityPlan: () => antigravityPlan({ home: homedir(), launch: serverLaunch(), platform: process.platform }),
  connectAgent: (provider, opts) => connectAgent(provider, opts),
  copyText: (text) => copyToClipboard(text),
}

const CommandsContext = createContext<TuiCommands>(defaultCommands)

export const CommandsProvider = CommandsContext.Provider

export function useCommands(): TuiCommands {
  return useContext(CommandsContext)
}

export interface LoadedConfig {
  config: PolyglotsConfig
  error?: string
}

export function useConfig(): LoadedConfig {
  const commands = useCommands()
  const [loaded] = useState<LoadedConfig>(() => {
    try {
      return { config: commands.loadConfig() }
    } catch (err) {
      return { config: DEFAULT_CONFIG, error: errorMessage(err) }
    }
  })
  return loaded
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
