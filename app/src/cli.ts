#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs'
import { docsUrl } from './docs-links.js'
import { basename, extname, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { Command, CommanderError } from 'commander'
import { editGlossary, editorReadyLine } from './commands/glossary-edit.js'
import { exportGlossary } from './commands/glossary-export.js'
import { importedLine, importGlossaryCsv } from './commands/glossary-import.js'
import { exportTm, type TmExportFormat } from './commands/tm-export.js'
import { fetchOutDir, fetchProjects, fullPath, resolveProjects } from './commands/fetch.js'
import { createProjectSearch, type ProjectSearch } from './commands/project-search.js'
import { runFetch, type FetchFlags } from './cli/fetch.js'
import { runLint, type LintFlags } from './cli/lint.js'
import { CONFIG_FILE } from './lint/config.js'
import { makePot } from './lint/make-pot.js'
import { ignoreClosedPipe } from './closed-pipe.js'
import { dataClient, type DataClient } from './data/download.js'
import { loadProjectList } from './data/project-list.js'
import { httpGet } from './wporg/http.js'
import { warnAboutLocalModel, warnAboutLocalReview, warnUniversalOnly } from './cli/run-notices.js'
import { copyRules, describeRules, editRules, NO_SUCH_FILE, noRulesFileLines, openInEditor, renderRulesReport, rulesReport, type OpenEditor } from './cli/rules.js'
import type { ReplyUnit } from './commands/fetch-report.js'
import { describeTemplates, editTemplate, renderReply, resolveReplyTemplate } from './cli/templates.js'
import { DEFAULT_TEMPLATE, deleteTemplate, fillBatchReply, listTemplates, normaliseRequester, templateFile, templatesDir } from './reply/templates.js'
import { loadLocaleRules, localeRulesFile } from './rules/load.js'
import { planRulesFetch, writeRulesFetch } from './commands/rules-fetch.js'
import { formatBytes, planTmFetch, runTmFetch } from './commands/tm-fetch.js'
import { openRulesDraft, saveRulesDraft, type RulesDraft } from './rules/edit.js'
import { moveLegacyProperNouns } from './rules/legacy-names.js'
import { removedEditLine, syncGlossary, syncedLine } from './commands/glossary-sync.js'
import { isReviewOutput, outputPath, reviewFile } from './commands/review.js'
import { splitPo } from './commands/split.js'
import { watchKeys } from './cli/keys.js'
import { watchControlFile } from './run-control-file.js'
import { controlEvent, createRunControl, type RunState } from './run-control.js'
import { importTmx } from './commands/tm-import.js'
import { translateFile, type TranslateSummary } from './commands/translate.js'
import { findServer, probeServer, serve, type WebInterface } from './commands/serve.js'
import { SERVE_PORT, startServe } from './serve/server.js'
import { DEFAULT_STATS_FILE, serveStats, writeStats } from './commands/stats.js'
import { openJobsDb } from './jobs/db.js'
import { runningRunCount, stopOwnRuns } from './jobs/runs.js'
import { stopOnSignal } from './jobs/stop-on-signal.js'
import { openInBrowser, portInUseWarning } from './stats/server.js'
import { rulesBuilderUrl } from './rules/builder-url.js'
import { localeDisplayName, wpCodeOf } from './wporg/locales.js'
import { listLocaleData, LocaleDataRemovalError, localeDataCounts, removeLocaleData, type LocaleDataCounts } from './locale-data.js'
import { CODEX_EFFORTS, DEFAULT_CONFIG, isHttpUrl, loadConfig, loadSecrets, maskSecret, saveConfig, saveSecret, unsetConfig } from './config.js'
import {
  UsageError,
  expandFileArgs,
  namedFiles,
  isSecretName,
  parseCsvDelimiter,
  parseDraftEngine,
  parseReviewProvider,
  parseLocaleArg,
  parsePositiveInt,
  parseSecretName,
  parseServePort,
  secretForEngine,
} from './cli/args.js'
import { createProgressReporter, createReviewProgressReporter } from './cli/progress.js'
import { loadPo } from './po/po-file.js'
import { headerLocaleNotice, localeDefaultHelp, requireLocale, resolveFileLocale } from './cli/locale.js'
import { eventReporter, eventsOfItem, messagePainter, openJsonEvents, reviewAgent, runEvent, translateAgent, type JsonEvents } from './cli/json-events.js'
import { batchExitCode, parseParallel, printBatchEnd, runBatchJobs, startProviderCheck, type BatchCli } from './cli/batch.js'
import { buildReport } from './review/message.js'
import { addInstallDirs } from './agent/install-dirs.js'
import { agentBinOverride, agentEngineLabel, agentModel, batchAdvice, codexBelowMinimum, codexHint, isReviewProvider, MIN_CODEX_VERSION } from './agent/providers.js'
import { defaultExec, discoverAgents, type AgentStatus } from './agent/discover.js'
import { checkConfigured, ProviderRefusal, type ProviderCheck } from './agent/agy-check.js'
import {
  checkLocalModel,
  discoverModels,
  kindLabel,
  matchesModel,
  modelFacts,
  serverBaseUrl,
  sanitizeDisplay,
  serverLabel,
  unavailableLine,
  type ModelCheck,
  type ModelServer,
} from './draft/discover.js'
import { localModelId, resolveLocalTarget, type LocalTarget } from './draft/local-chat.js'
import { createPainter, type Painter } from './ui/paint.js'
import { errorLine, header, hintLine, nextLine, okLine, warnLine } from './ui/messages.js'
import { runSetup } from './setup/run.js'
import { fixStepLines, renderSetupText, setupJson } from './setup/render.js'
import {
  antigravityFixSteps,
  antigravityPlan,
  applyAntigravitySetup,
  localApplyDeps,
  type AntigravityApplyResult,
  type AntigravityPlan,
  type FixStep,
} from './agent/antigravity-setup.js'
import { installHint, installSteps } from './agent/install-hints.js'
import { serverLaunch } from './mcp/config.js'
import { homedir } from 'node:os'
import { loadTuiState, saveTuiState } from './tui/state.js'
import { configNames } from './tui/setup.js'
import { table } from './ui/layout.js'
import { reviewSummary, statsServingSummary, statsSummary, translateSummary } from './cli/summaries.js'
import { LOCAL_REVIEW_NOTICE, localReviewBatchSize } from './review/local.js'
import type { RunTuiOptions } from './tui/index.js'
import type { DraftEngineChoice, Locale, PolyglotsConfig } from './types.js'
import { VERSION } from './version.js'
import { previewUsagePayload, resetUsageState, sendUsageInBackground, usageStatus, usageStateFile } from './usage/index.js'
import { checkForUpdate, installedBy, updateCheckEnabled, updateCommand, updateNotice } from './update/index.js'
import { debugEnabled } from './logs/debug.js'
import { checkGlossaries, glossaryNotice, stillStale, type StaleGlossary } from './glossary/freshness.js'
import { offerProblemReport, type ReportContext, type SendResult } from './cli/problem-report.js'
import { providerVersion, reportModel } from './report/offer.js'
import { DEFAULT_REPORTS_URL, sendReport } from './report/send.js'

const EXIT_OK = 0
const EXIT_ERROR = 1
const EXIT_USAGE = 2
const EXIT_STOPPED = 3


export interface CliStreams {
  stdin: NodeJS.ReadableStream & { isTTY?: boolean }
  stdout: { isTTY?: boolean; columns?: number; write(chunk: string): boolean }
  stderr: { isTTY?: boolean; columns?: number; write(chunk: string): boolean }
}

export type RunTui = (opts?: RunTuiOptions) => Promise<void>

export interface CliDeps {
  streams?: Partial<CliStreams>
  translate?: typeof translateFile
  importTmx?: typeof importTmx
  syncGlossary?: typeof syncGlossary
  exportGlossary?: typeof exportGlossary
  editGlossary?: typeof editGlossary
  importGlossary?: typeof importGlossaryCsv
  exportTm?: typeof exportTm
  reviewFile?: typeof reviewFile
  splitPo?: typeof splitPo
  writeStats?: typeof writeStats
  serveStats?: typeof serveStats
  // The web interface (src/commands/serve.ts). Injected so no test of the
  // command line, and no website demo, starts a server or finds a real one.
  serve?: typeof serve
  // Whether the web interface runs, for doctor. Injected so no test, and no
  // website demo, opens a socket or finds the developer's own server.
  findServer?: () => Promise<WebInterface>
  resolveProjects?: typeof resolveProjects
  fetchProjects?: typeof fetchProjects
  // Suggests a project for one fetch did not find. Injected so no test, and no
  // website demo, asks WordPress.org's directories or polyglots-data.
  projectSearch?: ProjectSearch
  openEditor?: OpenEditor
  runTui?: RunTui
  discoverAgents?: typeof discoverAgents
  discoverModels?: typeof discoverModels
  checkLocalModel?: typeof checkLocalModel
  // Records this process's running rows as stopped when a signal ends a run,
  // and sends the signal on; see stopOnSignal. Injected for tests, where a
  // real signal ends the worker and the real stop opens jobs.db.
  stopOwnRuns?: () => number
  raiseSignal?: (signal: NodeJS.Signals) => void
  // Injected so tests decide colour and glyphs themselves, instead of
  // inheriting whatever LANG, TERM or NO_COLOR the machine running them has.
  env?: NodeJS.ProcessEnv
  // Starts the weekly usage send without waiting for it (src/usage). Injected
  // so a test can see whether a command starts one without any request.
  sendUsage?: () => void
  // Resolves with the newer version npm holds, or undefined (src/update).
  // Injected so no test, and no website demo, asks the registry.
  checkUpdate?: () => Promise<string | undefined>
  // Resolves with the synced glossaries that are out of date (src/glossary).
  // Injected so no test, and no website demo, asks translate.wordpress.org.
  checkGlossary?: () => Promise<StaleGlossary[]>
  // Turns a plugin or theme folder into a .pot (src/lint/make-pot.ts).
  // Injected so no test, and no website demo, runs WP-CLI or downloads it.
  makePot?: typeof makePot
  // Reads the polyglots-data manifest and downloads the files it lists
  // (src/data). Injected so no test, and no website demo, reaches GitHub.
  dataClient?: DataClient
  // Opens a URL in the desktop's browser, false when it did not (over SSH,
  // or with no display). Injected so no test, and no website demo, starts one.
  openBrowser?: (url: string) => Promise<boolean>
  // Asks the configured provider whether it can take a batch: antigravity's
  // sign-in and quota, codex's sign-in and model (src/agent/agy-check.ts).
  // Injected so no test, and no website demo, runs agy or codex. Given the
  // run's --model when it has one, since that is the model codex will use.
  checkProvider?: (opts?: { model?: string }) => Promise<ProviderCheck>
  // Posts an encoded problem report (src/report/send.ts). Injected so no
  // test, and no website demo, reaches the reports endpoint.
  sendReport?: (body: Buffer) => Promise<SendResult>
  // The provider's --version line for a problem report (src/report/offer.ts).
  // Injected so no test, and no website demo, runs the agent's binary.
  providerVersion?: (provider: string) => Promise<string | undefined>
  // Makes antigravity's remaining setup: agy mcp add, and the allow-rules
  // merged into its settings.json (src/agent/antigravity-setup.ts). Injected
  // so no test, and no website demo, runs agy or writes into a ~/.gemini.
  configureAgent?: (plan: AntigravityPlan) => Promise<AntigravityApplyResult>
}

interface Cli {
  streams: CliStreams
  translate: typeof translateFile
  importTmx: typeof importTmx
  syncGlossary: typeof syncGlossary
  exportGlossary: typeof exportGlossary
  editGlossary: typeof editGlossary
  importGlossary: typeof importGlossaryCsv
  exportTm: typeof exportTm
  reviewFile: typeof reviewFile
  splitPo: typeof splitPo
  writeStats: typeof writeStats
  serveStats: typeof serveStats
  serve: typeof serve
  findServer: () => Promise<WebInterface>
  resolveProjects: typeof resolveProjects
  fetchProjects: typeof fetchProjects
  projectSearch: ProjectSearch
  openEditor: OpenEditor
  runTui: RunTui
  discoverAgents: typeof discoverAgents
  discoverModels: typeof discoverModels
  checkLocalModel: typeof checkLocalModel
  makePot: typeof makePot
  dataClient: DataClient
  openBrowser: (url: string) => Promise<boolean>
  checkProvider: (opts?: { model?: string }) => Promise<ProviderCheck>
  sendReport: (body: Buffer) => Promise<SendResult>
  providerVersion: (provider: string) => Promise<string | undefined>
  configureAgent: (plan: AntigravityPlan) => Promise<AntigravityApplyResult>
  // The runs this command started, and what a problem report about them
  // would say of the command, for the offer main makes once it has ended.
  // Collected here rather than returned, because a run that throws returns
  // nothing and is one of the runs a report is for.
  report: { runIds: number[]; context?: Omit<ReportContext, 'interactive'> }
  noteRun: (runId: number) => void
  // Listens for SIGINT and SIGTERM until the returned function is called.
  stopRunsOnSignal: () => () => void
  config: () => PolyglotsConfig
  // deps.env or process.env: what POLYGLOTS_DEBUG and the painters are read from.
  env: NodeJS.ProcessEnv
  // One painter per stream, because the two can disagree: stdout piped into
  // a file while stderr is still on a terminal.
  ui: { out: Painter; err: Painter }
  // Set while --json-events is in force; see startEvents.
  events?: JsonEvents
  // Starts writing events instead of text for this command.
  startEvents(command: string, target: true | string): void
  // Lines main had to say before --json-events was parsed, held for it.
  // Built when they are said, since the painter changes with the mode.
  heldForEvents: Array<() => string>
  out(line: string): void
  err(line: string): void
  // Why the command, or one of its files, failed.
  fail(message: string): void
}

// Loaded lazily so subcommands never pay for ink/react startup.
const loadTui: RunTui = async (opts) => {
  const { runTui } = await import('./tui/index.js')
  await runTui(opts)
}

function createCli(deps: CliDeps): Cli {
  const streams: CliStreams = {
    stdin: deps.streams?.stdin ?? process.stdin,
    stdout: deps.streams?.stdout ?? process.stdout,
    stderr: deps.streams?.stderr ?? process.stderr,
  }
  let cached: PolyglotsConfig | undefined
  const env = deps.env ?? process.env
  const report: Cli['report'] = { runIds: [] }
  const cli: Cli = {
    streams,
    env,
    ui: { out: createPainter(streams.stdout, env, streams.stderr), err: createPainter(streams.stderr, env, streams.stdout) },
    translate: deps.translate ?? translateFile,
    importTmx: deps.importTmx ?? importTmx,
    syncGlossary: deps.syncGlossary ?? syncGlossary,
    exportGlossary: deps.exportGlossary ?? exportGlossary,
    editGlossary: deps.editGlossary ?? editGlossary,
    importGlossary: deps.importGlossary ?? importGlossaryCsv,
    exportTm: deps.exportTm ?? exportTm,
    reviewFile: deps.reviewFile ?? reviewFile,
    splitPo: deps.splitPo ?? splitPo,
    writeStats: deps.writeStats ?? writeStats,
    serveStats: deps.serveStats ?? serveStats,
    serve: deps.serve ?? serve,
    findServer: deps.findServer ?? (() => findServer()),
    resolveProjects: deps.resolveProjects ?? resolveProjects,
    fetchProjects: deps.fetchProjects ?? fetchProjects,
    projectSearch: deps.projectSearch ?? createProjectSearch({ http: httpGet, loadList: () => loadProjectList(deps.dataClient ?? dataClient) }),
    openEditor: deps.openEditor ?? openInEditor,
    runTui: deps.runTui ?? loadTui,
    discoverAgents: deps.discoverAgents ?? discoverAgents,
    discoverModels: deps.discoverModels ?? discoverModels,
    checkLocalModel: deps.checkLocalModel ?? checkLocalModel,
    makePot: deps.makePot ?? makePot,
    dataClient: deps.dataClient ?? dataClient,
    openBrowser: deps.openBrowser ?? openInBrowser,
    // The config read when the check starts, not when the CLI was made: the
    // same cached config the run reads, so the two cannot name different
    // providers.
    checkProvider: deps.checkProvider ?? ((opts) => checkConfigured(defaultExec, (cached ??= loadConfig()), opts)),
    sendReport: deps.sendReport ?? ((body) => sendReport(fetch, body, env)),
    providerVersion: deps.providerVersion ?? ((provider) => providerVersion(provider, { env })),
    // The home agy itself reads, like agyPlan's, and the real environment:
    // agy needs its own PATH and HOME, not the injected env a test passes.
    configureAgent: deps.configureAgent ?? ((plan) => applyAntigravitySetup(plan, localApplyDeps(homedir()))),
    report,
    noteRun: (runId) => void report.runIds.push(runId),
    stopRunsOnSignal: () =>
      stopOnSignal({
        // Only installed around a run, so a run is what a signal interrupts.
        busy: () => true,
        stop: () => void (deps.stopOwnRuns ?? stopOwnRunsInJobsDb)(),
        ...(deps.raiseSignal === undefined ? {} : { raise: deps.raiseSignal }),
      }),
    config: () => (cached ??= loadConfig()),
    // Every line meant for stderr is a warning event from here on, at the one
    // place they all pass, rather than at each hint and notice: a call site
    // missed, or added later, would be human text in a stream a program is
    // parsing. The painter goes with it, so an event holds the sentence and
    // not the glyph and colour it is printed with. Failures are the one kind
    // of line that is not a warning, and go through fail.
    startEvents: (command, target) => {
      // A flag given twice: the first is already open and has its job line.
      if (cli.events !== undefined) return
      const events = openJsonEvents(target, streams.stdout, streams.stderr)
      events.write({ type: 'job', pid: process.pid, version: VERSION, command })
      cli.events = events
      cli.ui = { ...cli.ui, err: messagePainter }
      cli.err = (line) => {
        const message = line.trim()
        if (message !== '') events.write({ type: 'warning', message })
      }
      for (const line of cli.heldForEvents.splice(0)) cli.err(line())
    },
    heldForEvents: [],
    out: (line) => streams.stdout.write(`${line}\n`),
    err: (line) => streams.stderr.write(`${line}\n`),
    fail: (message) => {
      if (cli.events) cli.events.write({ type: 'error', message })
      else cli.err(errorLine(cli.ui.err, message))
    },
  }
  return cli
}

/**
 * --json-events, on the commands that run something.
 *
 * Opened by the option's own event, as the flag is parsed, and not in the
 * action: a command line refused after it, by commander or by polyglots, then
 * has its reason in the events too. A server that starts the command with no
 * stdio has nowhere else to read it.
 */
function withJsonEvents(
  cli: Cli,
  command: Command,
  // Whether a value is more likely one of the command's own arguments: the
  // flag's value is optional, so in `--json-events a.po b.po` commander takes
  // the first catalogue as the file, and events would be appended to it.
  taken: { isArgument: (value: string) => boolean; instead: string } = {
    isArgument: (value) => /\.pot?$/i.test(value),
    instead: 'Put the flag after the .po files, or name a file with --json-events=<file>.',
  },
): Command {
  return command
    .option('--json-events [file]', 'Write the run as JSON lines, one event each, to stdout or to a file, instead of progress and a summary')
    .on('option:json-events', (value: string | null) => {
      if (value !== null && (value === '' || taken.isArgument(value))) {
        throw new UsageError(`--json-events cannot write to "${value}". ${taken.instead}`)
      }
      cli.startEvents(command.name(), value ?? true)
    })
}

/** --control-file, on the same commands; the words are in run-control-file.ts. */
const withControlFile = (command: Command): Command =>
  command.option('--control-file <file>', 'Pause, resume or stop the run by writing one of those words to this file')

// The header names the run for a person; events carry the same facts.
function sayHeader(cli: Cli, ...facts: [command: string, subject: string, facts: Array<[string, string]>]): void {
  if (cli.events) return
  for (const line of header(cli.ui.err, ...facts)) cli.err(line)
}

// Where one file's events go: with its item when it is one of several.
const eventsFor = (cli: Cli, file: string, of: number): JsonEvents | undefined =>
  cli.events && of > 1 ? eventsOfItem(cli.events, { input: file, file }) : cli.events

// A run's row in jobs.db, noted for the problem report and, with
// --json-events, told to whoever follows the run.
const noteRunOf = (cli: Cli, file: string, events = cli.events, provider?: string) => (id: number) => {
  cli.noteRun(id)
  events?.write(runEvent(id, file, provider))
}

// Resolves to undefined when the interface closes without an answer (Ctrl-D, Ctrl-C in
// terminal mode, or a closed pipe); rl.question alone would leave the promise pending.
function ask(streams: CliStreams, question: string, hidden: boolean): Promise<string | undefined> {
  return new Promise((resolve) => {
    const output = hidden ? new Writable({ write: (_chunk, _enc, cb) => cb() }) : streams.stderr
    const rl = createInterface({ input: streams.stdin, output: output as NodeJS.WritableStream, terminal: hidden })
    let settled = false
    const settle = (answer: string | undefined) => {
      if (settled) return
      settled = true
      rl.close()
      resolve(answer)
    }
    rl.once('close', () => settle(undefined))
    rl.question(question, settle)
  })
}

async function confirm(streams: CliStreams, question: string): Promise<boolean> {
  const answer = await ask(streams, question, false)
  return answer !== undefined && /^y(es)?$/i.test(answer.trim())
}

// One locale's line. The list is compact: local glossary edits appear only
// when there are any, since they are the person's own work and cannot be
// fetched again, and the consistency cache, a cache of wp.org's answers, not
// at all. The line before a remove is complete, zeros included, because it is
// what the person agrees to delete: a locale holding only edits or cache
// rows must not read as all zeros and then ask to delete them.
function localeDataLine(c: LocaleDataCounts, complete: boolean): string {
  const n = (v: number) => v.toLocaleString('en-US')
  const parts = [
    `glossary ${n(c.glossary)}`,
    ...(complete || c.glossaryEdits > 0 ? [`local edits ${n(c.glossaryEdits)}`] : []),
    `memory ${n(c.tm)}`,
    `rules ${c.rulesFile ? 'yes' : 'no'}`,
    `drafts ${n(c.drafts)}`,
    `verdicts ${n(c.verdicts)}`,
    ...(complete ? [`consistency cache ${n(c.consistency)}`] : []),
  ]
  return `${c.locale}  ${localeDisplayName(c.locale)}  ${parts.join(' · ')}`
}

const holdsLocaleData = (c: LocaleDataCounts): boolean =>
  c.rulesFile || c.glossary + c.glossaryEdits + c.tm + c.consistency + c.drafts + c.verdicts > 0

/**
 * The locale remove acts on. locale list prints ids exactly as stored, and
 * a stray one (rows imported under tr_TR before ids were resolved) is listed
 * as tr_TR; resolving that argument to tr would remove the real locale's
 * data instead of the rows the list showed. So an argument under which rows
 * are stored is taken as it is, and anything else is resolved as everywhere
 * else. A count that throws is no answer, and falls through to the resolved
 * id, whose own count then reports the failure.
 */
function storedOrParsedLocale(raw: string): Locale {
  try {
    if (holdsLocaleData(localeDataCounts(raw))) return raw
  } catch {
    // See above.
  }
  return parseLocaleArg(raw)
}

async function removeLocale(cli: Cli, locale: Locale, flags: { yes?: boolean }, setExitCode: (code: number) => void): Promise<void> {
  let counts: LocaleDataCounts
  try {
    counts = localeDataCounts(locale)
  } catch (error) {
    // Not "Nothing is stored": a polyglots.db that cannot be read may hold
    // the memory, and a person told it is empty has no reason to look.
    cli.err(errorLine(cli.ui.err, `Could not read what is stored for ${locale}: ${errorMessage(error)}. Nothing was deleted.`))
    setExitCode(EXIT_ERROR)
    return
  }
  // Said before the running-job check: with nothing to delete there is
  // nothing a running job could be hurt by, and a refusal would read as if
  // there were.
  if (!holdsLocaleData(counts)) {
    cli.out(`Nothing is stored for ${locale}.`)
    // Nothing to delete is no reason to keep a default naming the locale
    // the person has just asked to be rid of, and the spec makes removing
    // the default unset it either way. Nothing is deleted, so nothing asks.
    unsetDefaultLocale(cli, locale)
    return
  }
  // removeLocaleData does not check this itself; its callers do. A running
  // review reads drafts and verdicts and writes new ones under this locale,
  // so a delete under it would be refilled within the batch, or leave the run
  // writing against a glossary that is no longer there. A jobs.db that cannot
  // be read is refused too: it may hold the run (see runningRunCount).
  const running = runningRunCount()
  if (running === 'unknown') {
    cli.err(errorLine(cli.ui.err, 'Could not check for a running review or translate: jobs.db could not be read. Nothing was deleted.'))
    setExitCode(EXIT_ERROR)
    return
  }
  if (running > 0) {
    cli.err(errorLine(cli.ui.err, 'A review or translate is running; try again when it ends.'))
    setExitCode(EXIT_ERROR)
    return
  }
  cli.out(localeDataLine(counts, true))
  cli.out(counts.templates ? 'Kept: run history, reply templates.' : 'Kept: run history.')
  if (flags.yes !== true) {
    // The question goes to stderr, so with either end redirected nobody
    // would see it; the same rule as template delete.
    const interactive = cli.streams.stdin.isTTY === true && cli.streams.stderr.isTTY === true
    if (!interactive) throw new UsageError('locale remove needs --yes when stdin or stderr is not a terminal')
    if (!(await confirm(cli.streams, 'Delete all of this? [y/N] '))) {
      cli.err(warnLine(cli.ui.err, 'Kept.'))
      setExitCode(EXIT_ERROR)
      return
    }
  }
  try {
    removeLocaleData(locale)
    cli.out(okLine(cli.ui.out, `Deleted what polyglots kept for ${locale}.`))
  } catch (error) {
    // Both databases are committed before any file is touched, so a failure
    // in the files comes after the memory has gone, and the bare error would
    // read as if nothing had happened. The default goes too in that case:
    // it would point at a locale whose glossary is no longer there.
    if (!(error instanceof LocaleDataRemovalError && error.databasesDone)) throw error
    cli.err(errorLine(cli.ui.err, `Deleted the data for ${locale}, but its file cleanup failed: ${errorMessage(error)}`))
    setExitCode(EXIT_ERROR)
  }
  unsetDefaultLocale(cli, locale)
}

// Unlike the picker, which refuses the current locale, the CLI allows it: a
// person removing a locale here has said so by name. Leaving it set would
// point every later command at a locale with no glossary, so it goes too,
// the same as config set defaultLocale "".
function unsetDefaultLocale(cli: Cli, locale: Locale): void {
  if (cli.config().defaultLocale !== locale) return
  unsetConfig('defaultLocale')
  cli.out(okLine(cli.ui.out, 'defaultLocale unset'))
}

async function readSecretFromStdin(streams: CliStreams, name: string): Promise<string | undefined> {
  if (!streams.stdin.isTTY) {
    const raw = await text(streams.stdin)
    return raw.split(/\r?\n/)[0] ?? ''
  }
  streams.stderr.write(`Enter value for ${name} (input hidden): `)
  try {
    return await ask(streams, '', true)
  } finally {
    streams.stderr.write('\n')
  }
}

// What the header names as the reviewer: provider and, when known, model,
// the same id the verdict cache keys on, so the line says whose judgement the
// run is about to record.
function reviewerLabel(config: PolyglotsConfig, model: string | undefined): string {
  if (config.reviewProvider === 'none') return 'rules only'
  if (config.reviewProvider === 'local') {
    try {
      return localModelId(resolveLocalTarget(config, model))
    } catch {
      return 'local (no model chosen)'
    }
  }
  const chosen = agentEngineLabel(config.reviewProvider, agentModel(config.reviewProvider, config, model))
  return chosen ? `${config.reviewProvider}:${chosen}` : config.reviewProvider
}

// What translate's header says about the review pass. Not reviewerLabel's
// "rules only": translate runs no review rules of its own, and the two cases
// with no reviewer differ in what they leave the person to check.
function translateReviewerLabel(config: PolyglotsConfig, draftEngine: DraftEngineChoice, model: string | undefined): string {
  if (draftEngine === 'none') return 'skipped (nothing drafted)'
  if (config.reviewProvider === 'none') return 'none, drafts written fuzzy'
  return reviewerLabel(config, model)
}

async function countTranslated(files: string[]): Promise<number> {
  let n = 0
  for (const file of files) {
    const po = await loadPo(file)
    n += po.units('all').length - po.units('pending').length
  }
  return n
}

interface TranslateFlags {
  all?: boolean
  fresh?: boolean
  dryRun?: boolean
  draftEngine?: string
  locale?: string
  batchSize?: string
  model?: string
  localModel?: string
  yes?: boolean
  debug?: boolean
  sendReport?: boolean
  controlFile?: string
}

interface ReviewFlags {
  locale?: string
  outDir?: string
  ai?: boolean
  batchSize?: string
  fresh?: boolean
  requester?: string
  template?: string
  parallel?: string
  debug?: boolean
  sendReport?: boolean
  controlFile?: string
}

async function runTranslate(cli: Cli, patterns: string[], flags: TranslateFlags): Promise<number> {
  const files = expandFileArgs(patterns)
  const config = cli.config()
  const { locale, fromHeader } = await resolveFileLocale(flags.locale, config, files)
  if (fromHeader) cli.err(hintLine(cli.ui.err, headerLocaleNotice(locale)))
  loadLocaleRules(locale)
  warnUniversalOnly(cli, locale)
  const draftEngine = parseDraftEngine(flags.draftEngine ?? config.defaultDraftEngine)
  // Parsed before the check starts, as on review: a refused --batch-size is
  // a refusal the command line makes on its own, and the check would
  // otherwise spawn agy for a run that never starts.
  const batchSize = resolveBatchSize(config, flags.batchSize)
  // Not with no engine, which drafts and so reviews nothing. A refusal
  // further down (a missing key, a declined --all) leaves the check to finish
  // on its own, a few seconds of a process nobody waits on.
  // With the run's --model, the model its review pass will use.
  const preflight = startProviderCheck(cli, draftEngine !== 'none', flags.model)
  // With no engine nothing is drafted, so nothing is reviewed either: the
  // local reviewer is neither checked nor warned about for a run that will
  // never ask it anything.
  const localReview = config.reviewProvider === 'local' && draftEngine !== 'none'
  const dryRun = flags.dryRun === true
  const mustConfirm = flags.all === true && flags.yes !== true && !dryRun
  // The prompt is written to stderr, so a redirected stderr would leave the user staring at
  // a silent process waiting for input.
  const interactive = cli.streams.stdin.isTTY === true && cli.streams.stderr.isTTY === true
  if (mustConfirm && cli.events) {
    throw new UsageError('--all requires --yes with --json-events (it re-translates already-translated entries)')
  }
  if (mustConfirm && !interactive) {
    throw new UsageError('--all requires --yes when stdin or stderr is not a terminal (it re-translates already-translated entries)')
  }

  const secrets = loadSecrets()
  const secretName = secretForEngine(draftEngine)
  if (secretName && !secrets[secretName]?.trim()) {
    throw new Error(`Draft engine "${draftEngine}" needs ${secretName}. Set it with: polyglots config set-key ${secretName}`)
  }
  // A local engine has no key to check, so its runner is asked instead, once
  // per invocation and before the --all question, so the warning is read
  // before saying yes. It warns and never refuses: a model mid-pull, a proxy
  // in front of Ollama or a name the matcher does not know would all read as
  // missing, and the first batch's own error stays the authoritative one. An
  // OpenAI-compatible target with no model at all is refused, by
  // resolveLocalTarget, because no run with it can succeed.
  const draftTarget = draftEngine === 'local' ? resolveLocalTarget(config, flags.localModel) : undefined
  if (draftTarget) await warnAboutLocalModel(cli, draftTarget)
  if (localReview) {
    const reviewTarget = resolveLocalTarget(config, flags.model)
    // The same model drafting and reviewing is asked about once.
    const same = draftTarget !== undefined && localModelId(draftTarget) === localModelId(reviewTarget)
    await warnAboutLocalReview(cli, reviewTarget, batchSize, locale, same ? 'skip-check' : 'check')
  }

  if (mustConfirm) {
    const n = await countTranslated(files)
    if (!(await confirm(cli.streams, `This will re-translate ${n} already-translated entries. Continue? [y/N] `))) {
      cli.err(warnLine(cli.ui.err, 'Aborted.'))
      return EXIT_ERROR
    }
  }

  const debug = debugEnabled({ ...(flags.debug === undefined ? {} : { flag: flags.debug }), config, env: cli.env })
  cli.report.context = {
    provider: config.reviewProvider,
    ...reportModel(config, flags.model),
    batchSize,
    sendWithoutAsking: flags.sendReport === true,
  }
  // One unreadable file must not abort the rest of a multi-file run; report it and move on.
  let failed = 0
  // One control for every file: a stop is for the command, not for the file it
  // happened to land in. Its events name no file for the same reason. No keys
  // drive it, so without --control-file it only ever says go.
  const control = createRunControl()
  let current: ((event: ReturnType<typeof controlEvent>) => void) | undefined
  const unsubscribe = control.subscribe((state: RunState) => {
    if (cli.events) cli.events.write(controlEvent(state))
    else current?.(controlEvent(state))
  })
  // After the subscription, so a word already in the file is told too.
  const unwatchFile = flags.controlFile === undefined ? () => {} : watchControlFile(flags.controlFile, control)
  try {
    for (const [i, file] of files.entries()) {
      // A stop heard in a file's last batch ends that file as done, so it is
      // asked again here: the next file would only open its run to stop it. The
      // first file is left to the run itself, whose summary then says it.
      if (i > 0 && (await control.gate()) === 'stop') {
        cli.err(warnLine(cli.ui.err, `Stopped: stopped before ${file}`))
        return EXIT_STOPPED
      }
      sayHeader(cli, 'translate', file, [
        ['locale', locale],
        ['draft', draftEngine === 'none' ? 'none (translation memory only)' : draftEngine],
        ['review', translateReviewerLabel(config, draftEngine, flags.model)],
      ])
      const events = eventsFor(cli, file, files.length)
      const report = events ? eventReporter(events) : createProgressReporter(cli.streams.stderr, cli.ui.err)
      current = report
      let summary: TranslateSummary
      const unwatchSignals = cli.stopRunsOnSignal()
      try {
        summary = await cli.translate({
          control,
          file,
          locale,
          mode: flags.all ? 'all' : 'pending',
          draftEngine,
          ...(flags.fresh ? { fresh: true } : {}),
          dryRun,
          batchSize,
          model: flags.model,
          ...(flags.localModel ? { localModel: flags.localModel } : {}),
          secrets,
          // No agent is spawned when nothing is drafted, so none is named.
          bin: draftEngine === 'none' ? undefined : agentBinOverride(config.reviewProvider, process.env),
          debug,
          onWarn: (line) => (events ? events.write({ type: 'warning', message: line.trim() }) : cli.err(warnLine(cli.ui.err, line))),
          ...(preflight === undefined ? {} : { preflight }),
          onRunStarted: noteRunOf(cli, file, events, translateAgent(draftEngine)),
          onProgress: report,
        })
      } catch (error) {
        report.finish()
        // Signed out or out of quota is true of every file still to come, so
        // the command ends here rather than refusing each one in turn.
        if (error instanceof ProviderRefusal) {
          cli.fail(error.message)
          return EXIT_ERROR
        }
        const message = `${file}: ${errorMessage(error)}`
        if (events) events.write({ type: 'error', message })
        else cli.fail(message)
        failed += 1
        continue
      } finally {
        unwatchSignals()
      }
      report.finish()
      // The done event has the summary, and in it why the run stopped.
      if (cli.events) {
        if (summary.stopped) return EXIT_STOPPED
        continue
      }
      for (const line of translateSummary(cli.ui.out, summary, dryRun)) cli.out(line)
      if (summary.stopped) {
        cli.err(warnLine(cli.ui.err, `Stopped: ${summary.stopped}`))
        cli.err(hintLine(cli.ui.err, 'Already-written entries are kept; re-run the same command to resume.'))
        return EXIT_STOPPED
      }
    }
  } finally {
    unwatchFile()
    unsubscribe()
  }
  return failed > 0 ? EXIT_ERROR : EXIT_OK
}

/**
 * `review a.po b.po`: several local files through the batch fetch runs, so a
 * folder of exports is one command and the menu's marked files have a
 * command-line equivalent. One file keeps the single review's own output.
 *
 * Every locale is settled before anything runs, and a file nobody can place
 * refuses the whole command. The other choice, failing that file in the
 * table, would leave the person to find out after the rest had spent their
 * calls; a refusal here costs nothing. With no locale given or configured,
 * each file is read for its own, the way a single file is, so a folder
 * holding two languages' exports is still one command.
 */
async function runReviewMany(cli: Cli, files: string[], flags: ReviewFlags): Promise<number> {
  const parallel = parseParallel(flags.parallel)
  const config = cli.config()
  const localeOf = new Map<string, Locale>()
  if (flags.locale !== undefined || config.defaultLocale !== undefined) {
    const { locale } = await resolveFileLocale(flags.locale, config, files)
    for (const file of files) localeOf.set(file, locale)
  } else {
    for (const file of files) {
      try {
        localeOf.set(file, (await resolveFileLocale(undefined, config, [file])).locale)
      } catch (err) {
        if (err instanceof UsageError) throw new UsageError(`${file}: ${err.message}`)
        throw err
      }
    }
    const read = [...new Set(localeOf.values())]
    cli.err(
      hintLine(
        cli.ui.err,
        read.length === 1
          ? headerLocaleNotice(read[0]!)
          : `Locale per file, from each file's Language header (${read.join(', ')}). Pass --locale to choose one for every file.`,
      ),
    )
  }
  const locales = [...new Set(localeOf.values())]
  // Before anything else, for every locale in the batch: a review must not
  // run on rules the person believes are in force when the file that says so
  // cannot be read.
  for (const locale of locales) {
    loadLocaleRules(locale)
    warnUniversalOnly(cli, locale)
  }
  // The reply template for each locale in the batch, settled before the run
  // as for one file, so a --template that names nothing is refused before any
  // batch is paid for. One --template and one --requester for every file: the
  // command has one set of flags, and a requester given greets each reply.
  const replyTemplates = new Map<Locale, string>()
  for (const locale of locales) {
    const name = resolveReplyTemplate(locale, flags.template)
    if (name !== undefined) replyTemplates.set(locale, name)
  }
  if (replyTemplates.size === 0 && flags.requester !== undefined) {
    cli.err(hintLine(cli.ui.err, `No reply template for ${locales.join(', ')}, so --requester is not used. Create one with: polyglots template edit ${locales[0]!}`))
  }
  const requester = normaliseRequester(flags.requester)
  const batchSize = resolveBatchSize(config, flags.batchSize)
  const advice = batchAdvice(config.reviewProvider, batchSize)
  if (advice) cli.err(warnLine(cli.ui.err, advice))
  if (config.reviewProvider === 'local' && flags.ai !== false) {
    await warnAboutLocalReview(cli, resolveLocalTarget(config), batchSize, locales[0]!)
  }
  const noReviewer = config.reviewProvider === 'none'
  if (noReviewer && flags.ai !== false) {
    cli.err(hintLine(cli.ui.err, 'reviewProvider is none, so this review runs the rules only, with no AI.'))
  }
  const rulesOnly = flags.ai === false || noReviewer
  refuseSharedOutputs(files, { ...(flags.outDir ? { outDir: flags.outDir } : {}), noAi: rulesOnly })
  sayHeader(cli, 'review', `${files.length} files`, [
    ['locale', locales.join(', ')],
    ['review', rulesOnly ? 'rules only' : reviewerLabel(config, undefined)],
    ['parallel', String(parallel)],
  ])

  const batchCli: BatchCli = {
    stdin: cli.streams.stdin,
    config: cli.config,
    reviewFile: cli.reviewFile,
    translate: cli.translate,
    stopRunsOnSignal: cli.stopRunsOnSignal,
    checkProvider: cli.checkProvider,
    onRunStarted: cli.noteRun,
    ...(cli.events ? { events: cli.events } : {}),
    env: cli.env,
    ui: cli.ui,
    out: cli.out,
    err: cli.err,
  }
  cli.report.context = {
    provider: rulesOnly ? 'rules' : config.reviewProvider,
    // No model took part in a rules-only run, so the report names none.
    ...(rulesOnly ? {} : reportModel(config, undefined)),
    batchSize,
    parallel,
    sendWithoutAsking: flags.sendReport === true,
  }
  const preflight = startProviderCheck(cli, !rulesOnly)
  const ends = await runBatchJobs(batchCli, files.map((file) => ({ input: file, file })), {
    review: true,
    ...(preflight === undefined ? {} : { preflight }),
    localeOf: (file) => localeOf.get(file)!,
    parallel,
    batchSize,
    draftEngine: config.defaultDraftEngine,
    ...(rulesOnly ? { noAi: true } : {}),
    ...(flags.fresh ? { fresh: true } : {}),
    ...(flags.outDir ? { outDir: flags.outDir } : {}),
    ...(flags.debug ? { debug: true } : {}),
    ...(flags.controlFile === undefined ? {} : { controlFile: flags.controlFile }),
    noun: 'file',
  })
  // Each file's end event has said how it ended, so only the code is left.
  if (cli.events) return batchExitCode(ends)
  // Read at the end of the run, as for one file, so an edit made while it ran
  // is the one used.
  const replyOf = (unit: ReplyUnit) => {
    const name = unit.review === undefined ? undefined : replyTemplates.get(unit.review.locale)
    if (unit.review === undefined || name === undefined) return undefined
    const text = readFileSync(templateFile(unit.review.locale, name), 'utf8')
    return { name, text: fillBatchReply(text, { review: unit.review, ...(unit.message ? { message: unit.message } : {}) }, requester) }
  }
  const rows = files.map((file, i) => ({ input: file, end: ends[i]! }))
  return printBatchEnd(batchCli, rows, 'Reviewed', replyOf, cli.config().wporgUsername ?? '')
}

/**
 * Refuses a batch in which two inputs would write the same output file.
 * expandFileArgs already drops a path named twice, but two different paths
 * can still meet: with --out-dir every output goes to one folder under its
 * input's basename, so x/foo-tr.po and y/foo-tr.po both become
 * out/foo-tr-repaired.po. Run anyway, the table would show both done and
 * print both requester messages while only the last writer's file is on
 * disk, which is worse than refusing, since nobody would know to look.
 *
 * Compared without case: on the default macOS and Windows file systems
 * Foo-tr.po and foo-tr.po are one file. On a case-sensitive disk that
 * refuses a batch that would have been safe, which costs a rename; missing
 * the collision would cost a review.
 */
function refuseSharedOutputs(files: string[], opts: { outDir?: string; noAi: boolean }): void {
  const seen = new Map<string, string>()
  for (const file of files) {
    const target = outputPath(file, opts)
    const key = target.toLowerCase()
    const first = seen.get(key)
    if (first !== undefined) {
      throw new UsageError(
        `${first} and ${file} would both write ${target}. Review them in separate runs, or without --out-dir.`,
      )
    }
    seen.set(key, file)
  }
}

/**
 * The batch size a run uses: the flag, or the configured one, or for the
 * experimental local reviewer the smaller of that and its own default. A
 * batch sized for an agent (the configured value is often 100) is three
 * times what an 8k context holds, and a prompt over the edge is cut without
 * a word on most local servers.
 */
function resolveBatchSize(config: PolyglotsConfig, flag: string | undefined): number {
  if (flag !== undefined) return parsePositiveInt('--batch-size', flag)
  return config.reviewProvider === 'local' ? localReviewBatchSize(config.batchSize) : config.batchSize
}

// defaultLocale named first and by hand: it has no default, so it is not a key
// of DEFAULT_CONFIG, and leaving it out would make it impossible to set.
// usageStats likewise: absent means never asked, so it has no default either.
// updateCheck too: absent means on, so it is not written into every config.
// debug likewise, absent meaning off, and problemReports, absent meaning ask.
// autoSyncGlossary, absent meaning off, is the app's alone, but kept here so
// it is set and listed the way every other on/off key is. fetchDir, absent
// meaning the current folder.
const CONFIG_KEYS = ['defaultLocale', ...Object.keys(DEFAULT_CONFIG), 'usageStats', 'updateCheck', 'debug', 'problemReports', 'autoSyncGlossary', 'fetchDir'] as Array<
  keyof PolyglotsConfig
>
// The parts of the two local server settings, settable on their own. Dotted
// rather than a nested `config set ollama '{...}'`, because nobody should have
// to type JSON to change a model name.
const SERVER_KEYS = [
  'ollama.model',
  'ollama.baseUrl',
  'ollama.contextLength',
  'openaiCompatible.model',
  'openaiCompatible.baseUrl',
  'openaiCompatible.contextLength',
] as const
type ServerKey = (typeof SERVER_KEYS)[number]
type ServerGroup = 'ollama' | 'openaiCompatible'
type ServerField = 'model' | 'baseUrl' | 'contextLength'

function isServerKey(key: string): key is ServerKey {
  return (SERVER_KEYS as readonly string[]).includes(key)
}

function splitServerKey(key: ServerKey): [ServerGroup, ServerField] {
  return key.split('.') as [ServerGroup, ServerField]
}

// The codex provider's two overrides. Their own group rather than part of
// SERVER_KEYS: there is no server, no URL and no model check to run after
// saving, and an empty value removes the key instead of being refused.
const CODEX_KEYS = ['codex.model', 'codex.effort'] as const
type CodexKey = (typeof CODEX_KEYS)[number]

function isCodexKey(key: string): key is CodexKey {
  return (CODEX_KEYS as readonly string[]).includes(key)
}

// undefined for an empty value, which removes the override: codex falls back
// to its own config.toml, the same way an empty contextLength does above.
function coerceCodexValue(key: CodexKey, raw: string): string | undefined {
  const value = raw.trim()
  if (value === '') return undefined
  if (key === 'codex.effort') {
    if ((CODEX_EFFORTS as readonly string[]).includes(value)) return value
    throw new UsageError(`${key} must be one of ${CODEX_EFFORTS.join(', ')}, got "${raw}"`)
  }
  if (/\s/.test(value)) throw new UsageError(`${key} must be a model name without spaces, got "${raw}"`)
  return value
}

const SETTABLE_KEYS = [...CONFIG_KEYS, ...SERVER_KEYS, ...CODEX_KEYS].join(', ')

function parseHttpUrl(key: string, raw: string): string {
  const url = raw.trim()
  if (!isHttpUrl(url)) throw new UsageError(`${key} must be an http or https URL, got "${raw}"`)
  return url
}

function isConfigKey(key: string): key is keyof PolyglotsConfig {
  return (CONFIG_KEYS as string[]).includes(key)
}

function coerceConfigValue(key: keyof PolyglotsConfig, raw: string): PolyglotsConfig[typeof key] {
  switch (key) {
    case 'batchSize':
    case 'localIdleTimeout':
      return parsePositiveInt(key, raw)
    case 'consistencyTtlDays':
      if (!/^\d+$/.test(raw.trim())) throw new UsageError(`${key} must be a non-negative integer, got "${raw}"`)
      return Number(raw)
    case 'defaultDraftEngine':
      return parseDraftEngine(raw)
    case 'reviewProvider':
      return parseReviewProvider(raw)
    case 'localServerKind': {
      const kind = raw.trim()
      if (kind === 'ollama' || kind === 'openai-compatible') return kind
      throw new UsageError(`${key} must be ollama or openai-compatible, got "${raw}"`)
    }
    case 'openaiCompatible':
      throw new UsageError(
        'openaiCompatible has a model, a baseUrl and a contextLength; set them with: polyglots config set openaiCompatible.model <id> (or openaiCompatible.baseUrl <url>, openaiCompatible.contextLength <tokens>)',
      )
    case 'defaultLocale':
      return parseLocaleArg(raw)
    // Validated here as well as in the schema, so a typo is refused at the
    // moment it is typed rather than at the next review, where it would be
    // welded into a link posted under the reviewer's name.
    case 'wporgUsername': {
      const name = raw.trim()
      if (name !== '' && !/^[A-Za-z0-9_-]+$/.test(name)) {
        throw new UsageError(`${key} may only hold letters, digits, hyphens and underscores, got "${raw}"`)
      }
      return name
    }
    // Validated here as well as in the schema, so the person is told which
    // entry is wrong rather than an index into an array they typed as a list.
    case 'localModelServers':
      return raw
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)
        .map((entry) => parseHttpUrl(key, entry))
    // on and off, the words the issue and the docs use; true and false too,
    // since that is what config.json holds and what someone will type.
    case 'usageStats':
    case 'updateCheck':
    case 'debug':
    case 'autoSyncGlossary': {
      const value = raw.trim().toLowerCase()
      if (value === 'on' || value === 'true') return true
      if (value === 'off' || value === 'false') return false
      throw new UsageError(`${key} must be on or off, got "${raw}"`)
    }
    // Stored as a full path: a relative one would name another folder on every
    // run started somewhere else.
    case 'fetchDir':
      return fullPath(raw)
    case 'problemReports': {
      const value = raw.trim().toLowerCase()
      if (value === 'ask' || value === 'never') return value
      throw new UsageError(`${key} must be ask or never, got "${raw}"`)
    }
    case 'ollama':
      throw new UsageError(
        'ollama has a model, a baseUrl and a contextLength; set them with: polyglots config set ollama.model <name> (or ollama.baseUrl <url>, ollama.contextLength <tokens>)',
      )
  }
}

// undefined only for an empty contextLength, which unsets it: the server's
// own default applies again.
function coerceServerValue(key: ServerKey, raw: string): string | number | undefined {
  const [, field] = splitServerKey(key)
  if (field === 'baseUrl') return parseHttpUrl(key, raw)
  if (field === 'contextLength') return raw.trim() === '' ? undefined : parsePositiveInt(key, raw)
  // Model names never hold whitespace, on Ollama or on any OpenAI-compatible
  // server, so a space inside is a typo or two arguments run together, and
  // would only surface as a 404 on batch one.
  const model = raw.trim()
  if (model === '' || /\s/.test(model)) throw new UsageError(`${key} must be a model name without spaces, got "${raw}"`)
  return model
}

function formatConfigValue(key: keyof PolyglotsConfig, value: PolyglotsConfig[keyof PolyglotsConfig]): string {
  if (key === 'ollama' || key === 'openaiCompatible') {
    const { baseUrl, model, contextLength } = value as PolyglotsConfig['ollama']
    const context = contextLength === undefined ? '' : `, ${contextLength}-token context`
    return `${model || '(no model)'} at ${baseUrl}${context}`
  }
  if (key === 'localModelServers') {
    const servers = value as string[]
    return servers.length === 0 ? '(none)' : servers.join(', ')
  }
  if (key === 'defaultLocale' && value === undefined) return '(not set)'
  if (key === 'fetchDir') return value === undefined || String(value).trim() === '' ? '(the current folder)' : String(value)
  if (key === 'usageStats') return value === true ? 'on' : value === false ? 'off' : '(not asked; off)'
  if (key === 'updateCheck') return value === false ? 'off' : 'on'
  if (key === 'debug' || key === 'autoSyncGlossary') return value === true ? 'on' : 'off'
  if (key === 'problemReports') return value === 'never' ? 'never' : 'ask'
  return String(value)
}

// The rules file's list, the one Locale rules shows as Always capitalized.
// A file with no list runs the built-in names, so those are where an edit
// starts: a list written to the file replaces the built-in one, and writing
// only the new name would drop Türkiye and the rest.
function nameDraft(locale: Locale): { draft: RulesDraft; names: string[] } {
  const draft = openRulesDraft(locale)
  return { draft, names: [...(draft.value.properNouns?.always ?? draft.builtIn.properNouns.always)] }
}

async function saveNames(draft: RulesDraft, names: string[]): Promise<void> {
  await saveRulesDraft(draft, { ...draft.value, properNouns: { ...draft.value.properNouns, always: names } })
}

async function configAddName(cli: Cli, name: string, locale: Locale): Promise<number> {
  const trimmed = name.trim()
  if (!trimmed) throw new UsageError('name must not be empty')
  const { draft, names } = nameDraft(locale)
  if (names.includes(trimmed)) {
    cli.out(`${JSON.stringify(trimmed)} is already listed for ${locale}.`)
    return EXIT_OK
  }
  await saveNames(draft, [...names, trimmed])
  cli.out(okLine(cli.ui.out, `Added ${JSON.stringify(trimmed)} to the ${locale} proper nouns in ${basename(draft.path)}.`))
  return EXIT_OK
}

// The ufw shape: list-names prints numbers, remove-name takes them. Every
// item is resolved against the list as it stood when the command started,
// before anything is removed, so `remove-name 1 3` takes what was printed as 1
// and 3; resolving one at a time would make 3 whatever slid into that place
// after 1 left, which is ufw's own trap. An item may also be the name itself,
// for a script that cannot trust a number. One item that matches nothing
// refuses the whole call, so a typo never leaves the list half edited.
function resolveRemovals(list: readonly string[], items: readonly string[], listCommand: string): Set<string> {
  const picked = new Set<string>()
  for (const item of items) {
    const trimmed = item.trim()
    const entry = /^\d+$/.test(trimmed) ? list[Number(trimmed) - 1] : list.find((e) => e === trimmed)
    if (entry === undefined) {
      const what = /^\d+$/.test(trimmed) ? `There is no number ${trimmed}` : `${JSON.stringify(trimmed)} is not listed`
      throw new UsageError(`${what}; see: polyglots config ${listCommand}`)
    }
    picked.add(entry)
  }
  return picked
}

function configListNames(cli: Cli, locale: Locale): number {
  const { names } = nameDraft(locale)
  if (names.length === 0) {
    cli.out(`No proper nouns for ${locale}. Add one with: polyglots config add-name <name>`)
    return EXIT_OK
  }
  const width = String(names.length).length
  cli.out(`Proper nouns for ${locale}:`)
  for (const [i, name] of names.entries()) cli.out(`  ${String(i + 1).padStart(width)}  ${name}`)
  return EXIT_OK
}

async function configRemoveNames(cli: Cli, items: readonly string[], locale: Locale): Promise<number> {
  const { draft, names } = nameDraft(locale)
  const gone = resolveRemovals(names, items, `list-names --locale ${locale}`)
  await saveNames(draft, names.filter((n) => !gone.has(n)))
  for (const name of gone) cli.out(okLine(cli.ui.out, `Removed ${JSON.stringify(name)} from the ${locale} proper nouns in ${basename(draft.path)}.`))
  return EXIT_OK
}

function parseTmExportFormat(value: string | undefined): TmExportFormat | undefined {
  if (value === undefined) return undefined
  const format = value.trim().toLowerCase()
  if (format === 'tmx' || format === 'po') return format
  throw new UsageError(`Unknown format "${value}"; expected tmx or po`)
}

// The names left config.json for the locale rules file; a script still
// asking for the key is told where they went rather than that it never existed.
const NAMES_MOVED = 'proper nouns live in each locale rules file; see: polyglots config list-names, add-name, remove-name'

function configGet(cli: Cli, key: string | undefined): void {
  if (key === 'properNouns') throw new UsageError(NAMES_MOVED)
  const config = cli.config()
  const secrets = loadSecrets()
  if (key === undefined) {
    for (const k of CONFIG_KEYS) cli.out(`${k} = ${formatConfigValue(k, config[k])}`)
    cli.out(`DEEPL_API_KEY = ${maskSecret(secrets.DEEPL_API_KEY)}`)
    cli.out(`OPENAI_API_KEY = ${maskSecret(secrets.OPENAI_API_KEY)}`)
    return
  }
  if (isServerKey(key)) {
    const [group, field] = splitServerKey(key)
    cli.out(String(config[group][field] ?? ''))
    return
  }
  if (isCodexKey(key)) {
    cli.out(config.codex?.[key === 'codex.model' ? 'model' : 'effort'] ?? '')
    return
  }
  if (key === 'localModelServers') {
    // Comma-joined with no space, the form config set reads back.
    cli.out(config.localModelServers.join(','))
    return
  }
  if (isConfigKey(key)) {
    // The server objects and the per-locale maps printed as a line rather
    // than [object Object].
    // An unset locale prints as an empty line rather than "undefined", so a
    // script testing for one reads it as absent.
    if (key === 'usageStats') {
      cli.out(config.usageStats === undefined ? '' : formatConfigValue(key, config.usageStats))
      return
    }
    const formatted = key === 'ollama' || key === 'openaiCompatible'
    cli.out(formatted ? formatConfigValue(key, config[key]) : String(config[key] ?? ''))
    return
  }
  if (isSecretName(key)) {
    cli.out(maskSecret(secrets[key]))
    return
  }
  throw new UsageError(`Unknown config key "${key}"; expected one of ${SETTABLE_KEYS}, DEEPL_API_KEY, OPENAI_API_KEY`)
}

async function configSet(cli: Cli, key: string, raw: string): Promise<void> {
  if (key === 'properNouns') throw new UsageError(NAMES_MOVED)
  if (isSecretName(key)) throw new UsageError(`"${key}" is a secret; use: polyglots config set-key ${key}`)
  if (isServerKey(key)) {
    const [group, field] = splitServerKey(key)
    const value = coerceServerValue(key, raw)
    const { [field]: _previous, ...rest } = cli.config()[group]
    const saved = saveConfig({ [group]: value === undefined ? rest : { ...rest, [field]: value } })
    cli.out(okLine(cli.ui.out, value === undefined ? `${key} unset` : `${key} = ${value}`))
    // Saved first and checked after, with exit 0 either way: choosing a model
    // before pulling or loading it is ordinary, and the warning says what to run.
    if (field === 'model') {
      await warnAboutLocalModel(cli, {
        kind: group === 'ollama' ? 'ollama' : 'openai-compatible',
        baseUrl: saved[group].baseUrl,
        model: saved[group].model,
      })
    }
    return
  }
  if (isCodexKey(key)) {
    const field = key === 'codex.model' ? 'model' : 'effort'
    const value = coerceCodexValue(key, raw)
    const { [field]: _previous, ...rest } = cli.config().codex ?? {}
    saveConfig({ codex: value === undefined ? rest : { ...rest, [field]: value } } as Partial<PolyglotsConfig>)
    cli.out(okLine(cli.ui.out, value === undefined ? `${key} unset` : `${key} = ${value}`))
    return
  }
  if (!isConfigKey(key)) throw new UsageError(`Unknown config key "${key}"; expected one of ${SETTABLE_KEYS}`)
  // An empty locale is no locale: each file's Language header decides again.
  // An empty fetchDir is the current folder again.
  if ((key === 'defaultLocale' || key === 'fetchDir') && raw.trim() === '') {
    unsetConfig(key)
    cli.out(okLine(cli.ui.out, `${key} unset`))
    return
  }
  const saved = saveConfig({ [key]: coerceConfigValue(key, raw) })
  cli.out(okLine(cli.ui.out, `${key} = ${formatConfigValue(key, saved[key])}`))
  // The one door to the experimental reviewer, so the warning is said here.
  if (key === 'reviewProvider' && saved.reviewProvider === 'local') cli.err(warnLine(cli.ui.err, LOCAL_REVIEW_NOTICE))
  // On stderr so stdout stays the one confirmation line a script can read.
  if (key === 'reviewProvider' && saved.reviewProvider === 'codex') cli.err(hintLine(cli.ui.err, codexHint(agentModel('codex', saved))))
}

async function configSetKey(cli: Cli, rawName: string, value: string | undefined): Promise<number> {
  const name = parseSecretName(rawName)
  const entered = value ?? (await readSecretFromStdin(cli.streams, name))
  if (entered === undefined) {
    cli.err(warnLine(cli.ui.err, 'Cancelled.'))
    return EXIT_ERROR
  }
  const secret = entered.trim()
  if (!secret) throw new UsageError(`No value given for ${name}; pass it as an argument or on stdin`)
  saveSecret(name, secret)
  cli.out(okLine(cli.ui.out, `Saved ${name} (${maskSecret(secret)}).`))
  return EXIT_OK
}

const ENVIRONMENT_HELP = [
  '',
  'Environment:',
  '  POLYGLOTS_AGENT_BIN   agent executable for the review pass, whichever provider is set (default: claude or agy on PATH)',
  '  POLYGLOTS_CLAUDE_BIN  the older name, applied to claude only',
  '  POLYGLOTS_HOME        root for config/ and data/ instead of the XDG directories',
  "  POLYGLOTS_DEBUG=1     save each batch's prompt and agent output beside the run log, for every review, translate and fetch run (also: config set debug on)",
  '  POLYGLOTS_WP_BIN      wp executable for polyglots lint (default: wp on PATH, else WP-CLI downloaded and run with php)',
  '  POLYGLOTS_ASCII=1     plain ASCII glyphs instead of Unicode; =0 keeps Unicode (also NO_COLOR, FORCE_COLOR)',
  '  DO_NOT_TRACK=1        never send usage statistics, whatever usageStats says',
  '  POLYGLOTS_USAGE_URL   where opted-in usage statistics go (default: https://ada.tools/polyglots/api/usage)',
  `  POLYGLOTS_REPORTS_URL where problem reports go (default: ${DEFAULT_REPORTS_URL})`,
  '  NO_UPDATE_NOTIFIER=1  never check npm for a newer version (also CI, or: config set updateCheck off)',
].join('\n')

// Names what is kept, because that is the reason to think twice: the prompts
// hold the catalogue, and the folder is the one a problem report sends.
const DEBUG_HELP = "Save each batch's prompt and the agent's output beside the run log (also POLYGLOTS_DEBUG=1, or: config set debug on)"

const SEND_REPORT_HELP = 'If the run has a problem, send a problem report to the maintainer without asking'

const LIVE_WARNING = 'Sends one prompt to each usable agent; this spends a request on metered plans.'

function authText(status: AgentStatus): string {
  if (status.auth.state === 'signed-in') return status.auth.detail ? `signed in (${status.auth.detail})` : 'signed in'
  if (status.auth.state === 'signed-out') return 'signed out'
  return 'sign-in unknown'
}

function liveText(live: AgentStatus['live']): string | undefined {
  if (!live) return undefined
  return live.ok ? `live ok ${(live.ms / 1000).toFixed(1)}s` : `live failed: ${live.error ?? 'no reason given'}`
}

/**
 * The configured provider decides the exit code, not every provider: a
 * machine without agy is a fine machine for someone who reviews with claude,
 * and a scheduled review gated on this must not fail over an agent it never
 * runs.
 */
// The TUI wizard's work for anyone without a terminal, the agents the AI page
// sends here first among them. The steps live in src/setup/run.ts; this wires
// the real side effects, asks what a terminal can be asked, and prints.
async function runSetupCommand(
  cli: Cli,
  flags: { locale?: string; provider?: string; yes?: boolean; json?: boolean; configureAgent?: boolean },
): Promise<number> {
  const locale = requireLocale(flags.locale, cli.config())
  // local and none are left to config set: they are a choice to review
  // without an agent, and setup is the way in for someone who has one.
  const provider = flags.provider
  if (provider !== undefined && !isReviewProvider(provider)) {
    throw new UsageError(`--provider takes claude, antigravity or codex; set local or none with: polyglots config set reviewProvider ${provider}`)
  }
  const yes = flags.yes === true
  const interactive = cli.streams.stdin.isTTY === true && cli.streams.stderr.isTTY === true
  // Progress and questions go to stderr in every mode, so that with --json
  // stdout carries the one object and nothing else.
  const progress = (line: string) => cli.err(hintLine(cli.ui.err, line))
  // Once the input has closed nothing more is asked: a readline opened on a
  // closed stdin never answers and never closes, so the next question would
  // hold the command open for good.
  let closed = false
  const report = await runSetup(
    { locale, ...(provider === undefined ? {} : { provider }), yes },
    {
      config: () => cli.config(),
      secrets: loadSecrets,
      saveConfig,
      providerChosen: () => configNames('reviewProvider'),
      discoverAgents: (opts) => cli.discoverAgents(opts),
      antigravityPlan: agyPlan,
      syncGlossary: (opts) => cli.syncGlossary(opts),
      dataClient: cli.dataClient,
      // A closed input (Ctrl-D) is no answer rather than a no, so it is not
      // recorded as a decline that every later run, --yes included, would keep.
      confirmMemory: async () => {
        if (yes) return true
        if (!interactive || closed) return undefined
        const answer = await ask(cli.streams, 'Download and import? [y/N] ', false)
        if (answer === undefined) closed = true
        return answer === undefined ? undefined : /^y(es)?$/i.test(answer.trim())
      },
      // Its own switch, not --yes: --yes agrees to a download into polyglots'
      // own data, and this changes agy's configuration, which the person's
      // own agy sessions read too. An agent following the AI page passes it
      // only after the person has seen the steps and said yes.
      confirmAgentSetup: async (steps) => {
        if (flags.configureAgent === true) return true
        if (yes || !interactive || closed) return undefined
        cli.err(hintLine(cli.ui.err, 'antigravity needs these changes before it can review:'))
        for (const line of fixStepLines(cli.ui.err, steps, 2)) cli.err(line)
        const answer = await ask(cli.streams, 'Make these changes now? [y/N] ', false)
        if (answer === undefined) closed = true
        return answer === undefined ? undefined : /^y(es)?$/i.test(answer.trim())
      },
      applyAntigravitySetup: (plan) => cli.configureAgent(plan),
      progress,
      loadTuiState,
      saveTuiState,
    },
  )
  // The wizard's last question, put only where someone can answer it and has
  // not already: unset means off, so a setup that never asks sends nothing.
  if (!yes && interactive && !closed && cli.config().usageStats === undefined) {
    cli.err(hintLine(cli.ui.err, USAGE_QUESTION_NOTE))
    const answer = await ask(cli.streams, 'Send anonymous usage statistics? [y/N] ', false)
    if (answer !== undefined) saveConfig({ usageStats: /^y(es)?$/i.test(answer.trim()) })
  }
  if (flags.json === true) cli.out(JSON.stringify(setupJson(report), null, 2))
  else for (const line of renderSetupText(report, cli.ui.out)) cli.out(line)
  return report.ready ? EXIT_OK : EXIT_ERROR
}

// Read from the home the agent itself reads, which in a test is the temp one
// the suite points HOME at, and with the server this very install would start.
function agyPlan() {
  return antigravityPlan({ home: homedir(), launch: serverLaunch(), platform: process.platform })
}

// What doctor says antigravity still needs, only for an agy that is
// installed: registering tools with one that is not there cannot work.
function doctorAgySteps(a: AgentStatus): FixStep[] | undefined {
  if (a.provider !== 'antigravity' || a.path === undefined) return undefined
  const steps = antigravityFixSteps(agyPlan())
  return steps.length === 0 ? undefined : steps
}

// The vendor's install and sign-in commands, for the configured agent only
// and only while it is not usable. That agent is the one a review would run;
// printing codex's installer to someone who uses claude, because codex is
// absent too, would bury the one line that matters under two that do not.
function doctorInstallSteps(a: AgentStatus, configured: string): FixStep[] {
  if (a.provider !== configured || a.usable) return []
  return installSteps(installHint(a.provider, process.platform), a)
}

// The same facts the app's wizard gives beside its yes (USAGE_ANSWERS in
// src/tui/screens/Wizard.tsx), restated rather than imported, since importing
// the screen would load ink into every CLI command.
const USAGE_QUESTION_NOTE =
  'Usage statistics: counts only, at most once a week; never locale, project names, files, strings or your username. polyglots usage-stats show prints it.'

// Not running is no fault, so it has no mark of one, and only says what to type:
// whoever uses the page may not know that a command starts it.
function webInterfaceLine(p: Painter, web: WebInterface): string {
  const start = 'polyglots serve --open'
  switch (web.state) {
    case 'running':
      return okLine(p, `Web interface: running at http://127.0.0.1:${web.port}/ (polyglots ${web.version}, ${plural(web.runs, 'run')}, process ${web.pid})`)
    case 'stopped':
      return hintLine(p, `Web interface: not running. Start it with: ${start}`)
    case 'port-taken': {
      // Only the usual port is in the way of the next start.
      const how = web.port === SERVE_PORT ? `on another port with: ${start} --port <number>` : `with: ${start}`
      return warnLine(p, `Web interface: not running, and port ${web.port} is in use by another program. Start it ${how}`)
    }
    case 'unknown':
      return warnLine(p, `Web interface: could not be checked. ${web.problem}`)
  }
}

async function runDoctor(cli: Cli, flags: { json?: boolean; live?: boolean }): Promise<number> {
  const configured = cli.config().reviewProvider
  // Said in every mode, and never a part of the exit code, which is about the
  // reviewer.
  const webInterface = await cli.findServer()
  // No reviewer is a mode, not a missing agent. Discovery is not run at all:
  // it spawns every agent CLI to ask its version and sign-in, which is exactly
  // what someone who chose to work without AI asked not to have done, and its
  // answer could not change the exit code.
  if (configured === 'none') {
    if (flags.json) {
      cli.out(JSON.stringify({ configured, agents: [], webInterface }, null, 2))
      return EXIT_OK
    }
    cli.out(webInterfaceLine(cli.ui.out, webInterface))
    cli.out(okLine(cli.ui.out, 'Review provider: none (rules only, no AI)'))
    cli.out(hintLine(cli.ui.out, 'Reviews run the rules only. Choose an agent with: polyglots config set reviewProvider claude'))
    return EXIT_OK
  }
  const live = flags.live === true
  if (live) cli.err(warnLine(cli.ui.err, LIVE_WARNING))
  // account: antigravity is asked itself, through agy models and /usage, the
  // same two steps a run's check takes, so doctor cannot call ready an agy
  // that every batch would find signed out. Launch keeps the token file.
  const agents = await cli.discoverAgents({ refresh: true, account: true, ...(live ? { live: true } : {}) })
  // The experimental local reviewer is no agent, so its health is its model
  // check: the same question `models` answers, asked of the one target a
  // review would use. A live prompt is never sent to it; --live is for agents.
  // An OpenAI-compatible server with no model chosen is an answer too, not a
  // crash: the agents table is still worth printing, and the line says what
  // is missing.
  let local: { id: string; check: ModelCheck } | { unset: true } | undefined
  if (configured === 'local') {
    let target: LocalTarget | undefined
    try {
      target = resolveLocalTarget(cli.config())
    } catch {
      target = undefined
    }
    local = target ? { id: localModelId(target), check: await cli.checkLocalModel(target) } : { unset: true }
  }
  const mine = agents.find((a) => a.provider === configured)
  const ok = local
    ? 'check' in local && local.check.state === 'installed'
    : mine !== undefined && mine.usable && (!live || mine.live?.ok === true)
  // Install and sign-in first, then antigravity's own setup: an agy that is
  // signed out and not set up needs both, in that order.
  const install = new Map(agents.map((a) => [a, doctorInstallSteps(a, configured)] as const))
  const agySteps = new Map(
    agents.map((a) => {
      const steps = [...install.get(a)!, ...(doctorAgySteps(a) ?? [])]
      return [a, steps.length === 0 ? undefined : steps] as const
    }),
  )
  if (flags.json) {
    const rows = agents.map((a) => {
      const fixSteps = agySteps.get(a)
      return fixSteps === undefined ? a : { ...a, fixSteps }
    })
    cli.out(JSON.stringify({ configured, agents: rows, ...(local ? { local } : {}), webInterface }, null, 2))
    return ok ? EXIT_OK : EXIT_ERROR
  }
  const p = cli.ui.out
  const rows = agents.map((a) => {
    const facts = a.usable
      ? [a.path ?? a.bin, a.version, authText(a), a.model].filter((x): x is string => Boolean(x))
      : [a.reason ?? 'unavailable']
    const liveLine = liveText(a.live)
    if (liveLine) facts.push(liveLine)
    return [a.provider, a.usable ? p.paint('success', 'ready') : p.paint('error', 'unavailable'), facts.join('  ')]
  })
  const lines = table(rows)
  agents.forEach((a, i) => {
    cli.out(lines[i]!)
    // Each group on its own line, not only the one a run would judge: doctor
    // has no model to pick a group for, and the person reading it may be
    // about to switch to one.
    for (const q of a.quota?.lines ?? []) cli.out(hintLine(p, `quota: ${q.group} ${q.remaining}% left (${q.limit}, resets ${q.resetsAt})`))
    for (const note of a.notes) cli.out(hintLine(p, `note: ${note}`))
    const fixSteps = agySteps.get(a)
    if (fixSteps !== undefined) {
      for (const line of fixStepLines(p, fixSteps, 2)) cli.out(line)
      // The installers' own folders are searched as well as the PATH
      // (install-dirs.ts), so this terminal usually will do. One installed
      // elsewhere, by npm or Homebrew, is on the PATH of new terminals only.
      if (a.path === undefined && install.get(a)!.length > 0) {
        const hint = installHint(a.provider, process.platform)
        cli.out(hintLine(p, `  Then run polyglots doctor again, in a new terminal if it is still not found. Other ways to install, and help: ${hint.page}`))
      }
    }
    if (a.approvesCommands) {
      cli.out(warnLine(p, `antigravity runs every shell command without asking (toolPermission is always-proceed), so a string in a reviewed file can run one; see ${docsUrl('antigravity')}`))
    }
    if (a.provider === 'codex' && a.path !== undefined) {
      if (codexBelowMinimum(a.version)) {
        cli.out(warnLine(p, `codex ${a.version?.match(/\d+\.\d+\.\d+/)?.[0]} is older than ${MIN_CODEX_VERSION}; polyglots was built against ${MIN_CODEX_VERSION} or later`))
      }
      cli.out(hintLine(p, codexHint(agentModel('codex', cli.config()))))
    }
  })
  cli.out(webInterfaceLine(p, webInterface))
  // The closing line is the answer the exit code gives, so it carries the
  // glyph; the table above is detail.
  const status = (good: boolean, msg: string) => cli.out((good ? okLine : errorLine)(p, msg))
  if (local && 'unset' in local) {
    status(false, 'Review provider: local (experimental) (no model chosen)')
    cli.out(hintLine(p, 'Set one with: polyglots config set openaiCompatible.model <id>'))
    return EXIT_ERROR
  }
  if (local) {
    status(ok, `Review provider: local (experimental) ${local.id} (${checkText(local.check)})`)
    if (local.check.state !== 'installed' && local.check.message) cli.out(hintLine(p, local.check.message))
    return ok ? EXIT_OK : EXIT_ERROR
  }
  const state = !mine ? 'unknown' : mine.usable ? 'ready' : `unavailable: ${mine.reason ?? 'no reason given'}`
  status(ok, `Review provider: ${configured} (${state})`)
  return ok ? EXIT_OK : EXIT_ERROR
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

function checkText(check: ModelCheck): string {
  if (check.state === 'installed') return 'installed'
  if (check.state === 'missing') return 'not installed'
  return check.kind === 'openai-compatible' ? 'server unreachable' : 'Ollama unreachable'
}

/**
 * The exit code answers whether any local runner is up at all, so a script
 * can ask that one question. Whether the configured model is installed is
 * printed but does not decide it: an LM Studio-only machine is up.
 */
async function runModels(cli: Cli, flags: { json?: boolean }): Promise<number> {
  const config = cli.config()
  const servers = await cli.discoverModels({ refresh: true, config })
  // The target a local run would use. An OpenAI-compatible kind with no model
  // yet is not an error here: the listing is exactly where one is chosen from.
  let target: LocalTarget | undefined
  try {
    target = resolveLocalTarget(config)
  } catch {
    target = undefined
  }
  const configured = target ? await cli.checkLocalModel(target) : undefined
  const ok = servers.some((s) => s.state === 'up')
  if (flags.json) {
    cli.out(JSON.stringify({ servers, configured: configured ?? null }, null, 2))
    return ok ? EXIT_OK : EXIT_ERROR
  }
  const p = cli.ui.out
  const up = servers.filter((s) => s.state === 'up')
  // One table for the server lines, so their URLs line up across servers even
  // though each is followed by its own model rows.
  const serverLines = table(up.map((s) => [p.paint('heading', serverLabel(s)), s.target.baseUrl, plural(s.models.length, 'model')]), { gap: 3 })
  // Compared without the API version, as discovery lists servers.
  const configuredBase = target ? serverBaseUrl(target.baseUrl) : undefined
  up.forEach((server, at) => {
    cli.out(serverLines[at]!)
    const facts = server.models.map(modelFacts)
    const rows = server.models.map((model, i) => {
      const isConfigured =
        target !== undefined &&
        server.kind === target.kind &&
        server.target.baseUrl === configuredBase &&
        (target.kind === 'ollama' ? matchesModel(target.model, model) : model.name === target.model)
      const mark = isConfigured ? p.paint('accent', '(configured)') : ''
      // Only Ollama reports size, parameters and quantisation; the others
      // list a name and nothing else.
      return [sanitizeDisplay(model.name), ...(server.kind === 'ollama' ? facts[i]! : []), mark]
    })
    for (const line of table(rows, { indent: 2, align: ['left', 'right', 'left', 'left', 'left'] })) cli.out(line)
  })
  for (const server of servers.filter((s) => s.state !== 'up')) cli.out(hintLine(p, unavailableLine(server)))
  // Shown whatever the default engine: it costs nothing and answers the
  // question anyone reading a model list asks next.
  if (configured && target) {
    const line = `Local model: ${configured.model} (${kindLabel(target.kind)}, ${checkText(configured)})`
    cli.out(configured.state === 'installed' ? okLine(p, line) : warnLine(p, line))
    if (configured.state !== 'installed' && configured.message) cli.out(hintLine(p, configured.message))
  } else {
    cli.out(warnLine(p, 'Local model: none chosen for the OpenAI-compatible server. Set one with: polyglots config set openaiCompatible.model <id>'))
  }
  return ok ? EXIT_OK : EXIT_ERROR
}

function helpConfig(cli: Cli): PolyglotsConfig {
  try {
    return cli.config()
  } catch {
    return DEFAULT_CONFIG
  }
}

function buildProgram(cli: Cli, setExitCode: (code: number) => void): Command {
  const shown = helpConfig(cli)
  const program = new Command()
    .name('polyglots')
    .description('Translate WordPress .po files with machine drafts and AI review. Run without arguments for the interactive menu.')
    .version(VERSION)
    .exitOverride()
    .configureOutput({
      writeOut: (chunk) => cli.streams.stdout.write(chunk),
      writeErr: (chunk) => {
        // Commander's own refusals: an unknown option, a missing argument.
        if (cli.events) cli.fail(chunk.trim().replace(/^error: /, ''))
        else cli.streams.stderr.write(chunk)
      },
    })
    .addHelpText('after', '\nExit codes: 0 success, 1 error or aborted, 2 usage error, 3 run stopped early (API quota or rate limit).')

  const translateCommand = program
    .command('translate <files...>')
    .description('Translate pending (empty or fuzzy) entries of one or more .po files')
    .option('--all', 'Re-translate every entry, including already-translated ones (asks for confirmation)')
    .option('--fresh', 'Ignore the cached drafts and reviews, and translate again')
    .option('--dry-run', 'Run the pipeline without writing to the .po files')
    .option('--draft-engine <engine>', `Draft engine: deepl, openai, local, or none to fill from the translation memory only (default: ${shown.defaultDraftEngine})`)
    .option('--local-model <name>', 'Model for the local draft engine on this run, instead of the configured one')
    .option('--locale <locale>', `Target locale (${localeDefaultHelp(shown, true)})`)
    .option('--batch-size <n>', `Entries per draft/review batch (default: ${shown.batchSize})`)
    .option('--model <model>', 'Model for the review pass (the agent\'s, or the local reviewer\'s)')
    .option('--yes', 'Skip the --all confirmation prompt (required with --all when stdin is not a terminal)')
    .option('--debug', DEBUG_HELP)
    .option('--send-report', SEND_REPORT_HELP)
    .addHelpText('after', ENVIRONMENT_HELP)
    .action(async (files: string[], flags: TranslateFlags) => {
      setExitCode(await runTranslate(cli, files, flags))
    })
  withControlFile(withJsonEvents(cli, translateCommand))

  const rules = program.command('rules').description('Locale-specific rules: built-in switches, common mistakes, patterns, guidance')
  rules
    .command('edit [locale]')
    .description('Open the locale rules file in $VISUAL or $EDITOR, creating it with the defaults if needed')
    .action(async (raw: string | undefined) => {
      const locale = requireLocale(raw, cli.config(), { argument: 'polyglots rules edit' })
      for (const line of await editRules(locale, cli.openEditor, cli.ui.out)) cli.out(line)
    })
  rules
    .command('check [locale]')
    .description('Validate a locale rules file and summarise what it sets')
    .option('--file <path>', 'Check this file instead of the locale\'s file in the config folder')
    .option('--json', 'Print the result as one JSON object')
    .action((raw: string | undefined, flags: { file?: string; json?: boolean }) => {
      if (flags.file !== undefined && raw !== undefined) throw new UsageError('rules check takes a locale or --file, not both')
      // --file reads no config: a locale team checks a file before publishing
      // it, often on a machine where polyglots has never been set up.
      let locale: string | undefined
      let path = flags.file
      if (path === undefined) {
        locale = requireLocale(raw, cli.config(), { argument: 'polyglots rules check' })
        path = localeRulesFile(locale)
      }
      const report = rulesReport(path)
      if (flags.json) {
        cli.out(JSON.stringify(report))
        if (!report.valid) setExitCode(EXIT_ERROR)
        return
      }
      // A locale without a file is an answer, not a fault: it runs the
      // universal checks, as it always has. A path named with --file that is
      // not there is a mistake in the command, and says so.
      if (locale !== undefined && !report.valid && report.error === NO_SUCH_FILE) {
        for (const line of noRulesFileLines(locale, cli.ui.out)) cli.out(line)
        return
      }
      if (report.valid) for (const line of renderRulesReport(report, cli.ui.out)) cli.out(line)
      else {
        for (const line of renderRulesReport(report, cli.ui.err)) cli.err(line)
        setExitCode(EXIT_ERROR)
      }
    })
  rules
    .command('fetch [locale]')
    .description('Download the locale rules file from polyglots-data, after showing what it changes')
    .option('--yes', 'Replace a different local file without asking (required when stdin or stderr is not a terminal)')
    .action(async (raw: string | undefined, flags: { yes?: boolean }) => {
      const locale = requireLocale(raw, cli.config(), { argument: 'polyglots rules fetch' })
      const plan = await planRulesFetch(locale, cli.dataClient)
      if (plan.state === 'same') {
        cli.out(okLine(cli.ui.out, `${plan.path} is already the published file.`))
        return
      }
      for (const line of plan.summary) cli.out(line)
      // No question for a new file: there is nothing to lose, and the summary
      // above has already said what it sets. A replaced file is the person's
      // own work, possibly edited since they last fetched, so it is asked
      // about, by the same rule as template delete.
      if (plan.state === 'changed' && flags.yes !== true) {
        const interactive = cli.streams.stdin.isTTY === true && cli.streams.stderr.isTTY === true
        if (!interactive) throw new UsageError('rules fetch needs --yes to replace a file when stdin or stderr is not a terminal')
        if (!(await confirm(cli.streams, `This replaces ${plan.path}. Continue? [y/N] `))) {
          cli.err(warnLine(cli.ui.err, 'Kept.'))
          return
        }
      }
      await writeRulesFetch(plan)
      cli.out(okLine(cli.ui.out, `Wrote ${plan.path}.`))
      for (const line of describeRules(locale, cli.ui.out)) cli.out(line)
    })
  rules
    .command('copy <from> <to>')
    .description('Duplicate one locale\'s rules file as another\'s, e.g. nl_NL to nl_BE')
    .option('--force', 'Replace the target file if it exists')
    .action(async (from: string, to: string, flags: { force?: boolean }) => {
      for (const line of await copyRules(parseLocaleArg(from), parseLocaleArg(to), flags.force === true, cli.ui.out)) cli.out(line)
    })
  rules
    .command('path [locale]')
    .description('Print where the locale rules file lives')
    .action((raw: string | undefined) => {
      cli.out(localeRulesFile(requireLocale(raw, cli.config(), { argument: 'polyglots rules path' })))
    })
  rules
    .command('builder [locale]')
    .description('Open the rules builder on ada.tools in your browser, with the locale chosen')
    .action(async (raw: string | undefined) => {
      const locale = requireLocale(raw, cli.config(), { argument: 'polyglots rules builder' })
      // The address goes to stdout whether or not a browser opens: over SSH
      // none will, and the address is what the person copies to their own.
      const url = rulesBuilderUrl(wpCodeOf(locale) ?? locale)
      cli.out(url)
      if (!(await cli.openBrowser(url))) cli.err(hintLine(cli.ui.err, 'No browser opened here; open the address above in yours.'))
    })

  // Reply templates take the locale first and as a required argument, unlike
  // rules: with an optional name after it, an optional locale would make
  // "template edit approved" ambiguous between a locale and a name.
  const template = program.command('template').description('Reply templates: the whole comment posted back on a PTE request')
  template
    .command('edit <locale> [name]')
    .description(`Open a reply template in $VISUAL or $EDITOR, creating it from a starter if needed (default name: ${DEFAULT_TEMPLATE})`)
    .action(async (raw: string, name: string | undefined) => {
      for (const line of await editTemplate(parseLocaleArg(raw), name ?? DEFAULT_TEMPLATE, cli.openEditor, cli.ui.out)) cli.out(line)
    })
  template
    .command('list [locale]')
    .description('List the reply templates of one locale, or of every locale')
    .action((raw: string | undefined) => {
      for (const line of describeTemplates(raw === undefined ? undefined : parseLocaleArg(raw), cli.ui.out)) cli.out(line)
    })
  template
    .command('path <locale> [name]')
    .description('Print where a locale\'s reply templates live, or where one of them does')
    .action((raw: string, name: string | undefined) => {
      const locale = parseLocaleArg(raw)
      cli.out(name === undefined ? templatesDir(locale) : templateFile(locale, name))
    })
  template
    .command('delete <locale> <name>')
    .description('Delete a reply template (asks first; --yes skips the question)')
    .option('--yes', 'Delete without asking (required when stdin or stderr is not a terminal)')
    .action(async (raw: string, name: string, flags: { yes?: boolean }) => {
      const locale = parseLocaleArg(raw)
      // Checked before asking, so nobody confirms the deletion of nothing.
      if (!listTemplates(locale).includes(name)) {
        templateFile(locale, name)
        throw new UsageError(`No reply template "${name}" for ${locale}. See them with: polyglots template list ${locale}`)
      }
      if (flags.yes !== true) {
        // The question goes to stderr, so with either end redirected nobody
        // would see it; the same rule as translate --all.
        const interactive = cli.streams.stdin.isTTY === true && cli.streams.stderr.isTTY === true
        if (!interactive) throw new UsageError('template delete needs --yes when stdin or stderr is not a terminal')
        if (!(await confirm(cli.streams, `Delete the ${name} reply template for ${locale}? [y/N] `))) {
          cli.err(warnLine(cli.ui.err, 'Kept.'))
          setExitCode(EXIT_ERROR)
          return
        }
      }
      deleteTemplate(locale, name)
      cli.out(okLine(cli.ui.out, `Deleted the ${name} reply template for ${locale}.`))
    })

  const localeCommand = program.command('locale').description('What polyglots keeps for each locale: list it, or remove one locale\'s data')
  localeCommand
    .command('list')
    .description('List each locale with data: glossary, memory, rules file, drafts and verdicts')
    .action(() => {
      const all = listLocaleData()
      if (all.length === 0) cli.out('No locale data.')
      for (const c of all) cli.out(localeDataLine(c, false))
    })
  localeCommand
    .command('remove <locale>')
    .description('Delete a locale\'s glossary, memory, rules file and caches (asks first; --yes skips the question)')
    .option('--yes', 'Delete without asking (required when stdin or stderr is not a terminal)')
    .action((raw: string, flags: { yes?: boolean }) => removeLocale(cli, storedOrParsedLocale(raw), flags, setExitCode))

  const tm = program.command('tm').description('Translation memory')
  tm.command('import <files...>')
    .description('Import TMX or .po exports into the local translation memory (additive)')
    .option('--locale <locale>', `Target locale, as a WordPress code or wp.org slug (tr_TR, tr, nl/formal); stored under the slug (${localeDefaultHelp(shown)})`)
    .option('--project <name>', 'Tag imported entries with a project name')
    .action(async (patterns: string[], flags: { locale?: string; project?: string }) => {
      const files = expandFileArgs(patterns)
      const locale = requireLocale(flags.locale, cli.config())
      const result = await cli.importTmx(files, {
        locale,
        project: flags.project,
        onProgress: (e) => cli.err(hintLine(cli.ui.err, `${e.file}: ${e.entries} entries, ${e.upserted} upserted`)),
      })
      cli.out(okLine(cli.ui.out, `Imported ${result.files} file(s): ${result.entries} entries, ${result.upserted} upserted (locale ${locale}).`))
    })

  tm.command('fetch [locale]')
    .description("Download the locale's translation memory from polyglots-data and add what is new (never changes or deletes a row)")
    .option('--yes', 'Download and import without asking (required when stdin or stderr is not a terminal)')
    .action(async (raw: string | undefined, flags: { yes?: boolean }) => {
      const locale = requireLocale(raw, cli.config(), { argument: 'polyglots tm fetch' })
      const plan = await planTmFetch(locale, cli.dataClient)
      for (const line of plan.summary) cli.out(line)
      // Asked every time, unlike rules fetch's new file: the import cannot
      // be undone, it is tens of MiB, and the summary is the one place the
      // person sees how many rows it will add to a memory they cannot
      // regenerate. Checked before the download, so a refusal costs nothing.
      if (flags.yes !== true) {
        const interactive = cli.streams.stdin.isTTY === true && cli.streams.stderr.isTTY === true
        if (!interactive) throw new UsageError('tm fetch needs --yes when stdin or stderr is not a terminal')
        if (!(await confirm(cli.streams, 'Download and import? [y/N] '))) {
          cli.err(warnLine(cli.ui.err, 'Nothing downloaded.'))
          return
        }
      }
      const result = await runTmFetch(plan, cli.dataClient, {
        onProgress: (e) =>
          cli.err(hintLine(cli.ui.err, e.phase === 'downloading' ? `Downloading ${formatBytes(plan.entry.bytes)}` : `Imported ${e.done.toLocaleString('en-US')} of ${e.total.toLocaleString('en-US')}`)),
      })
      const n = (v: number) => v.toLocaleString('en-US')
      cli.out(
        okLine(
          cli.ui.out,
          `Imported ${n(result.added)} new strings (${n(result.present)} already present) from ${n(result.projects)} projects in ${(result.ms / 1000).toFixed(1)}s.`,
        ),
      )
    })

  const fetchCommand = program
    .command('fetch [names...]')
    .description('Fetch themes, plugins, core, meta and app projects from translate.wordpress.org and review or translate every one')
    .option('--get <status>', 'waiting (waiting and fuzzy strings, reviewed) or untranslated (translated)')
    .option('--parallel <n>', `Projects to run at once, 1 to 8 (default: 1)`)
    .option('--out-dir <dir>', `Where to save the exports (default: ${shown.fetchDir?.trim() ? fetchOutDir(shown) : 'the current folder'})`)
    .option('--force', 'With --get untranslated, replace a file that already exists instead of keeping it')
    .option('--no-readme', "Fetch a plugin's code only, not its readme as well")
    .option('--locale <locale>', `Locale (${localeDefaultHelp(shown)})`)
    .option('--batch-size <n>', `Entries per batch (default: ${shown.batchSize})`)
    .option('--fresh', 'Ignore cached verdicts or drafts and ask again')
    .option('--no-ai', 'Review only: run the deterministic checks, skipping AI adjudication')
    .option('--draft-engine <engine>', `Translate only: deepl, openai, local or none (default: ${shown.defaultDraftEngine})`)
    .option('--send-report', SEND_REPORT_HELP)
    .addHelpText(
      'after',
      "\nNames are slugs, wp-plugins/<slug>[/<sub-project>] or wp-themes/<slug>, core, meta and app paths\n(wp/dev, wp/dev/admin, meta/forums), or translate.wordpress.org URLs, as arguments or one per line on stdin.\nA core release such as wp/dev brings all its parts; any other path fetches that project only. A bare slug is tried as a theme first, then as a plugin. A plugin also brings its readme\nwhen it has strings to get; a URL that names one sub-project fetches only that one.",
    )
    // Fetch reviews and translates what it downloads, so the run log, debug
    // mode and problem reports are its own as much as review's.
    .addHelpText('after', ENVIRONMENT_HELP)
    .action(async (names: string[], flags: FetchFlags & { sendReport?: boolean }) => {
      const config = cli.config()
      // Set before the run and read only if one started, by which point
      // runFetch has accepted these flags; a bad one never reaches the offer.
      // A rules-only review names no model: no model took part.
      const context: Omit<ReportContext, 'interactive'> = {
        provider: flags.ai === false ? 'rules' : config.reviewProvider,
        ...(flags.ai === false ? {} : reportModel(config, undefined)),
        sendWithoutAsking: flags.sendReport === true,
      }
      cli.report.context = context
      setExitCode(
        await runFetch(
          {
            stdin: cli.streams.stdin,
            progress: cli.streams.stderr,
            config: cli.config,
            resolveProjects: cli.resolveProjects,
            fetchProjects: cli.fetchProjects,
            projectSearch: cli.projectSearch,
            reviewFile: cli.reviewFile,
            translate: cli.translate,
            stopRunsOnSignal: cli.stopRunsOnSignal,
            checkProvider: cli.checkProvider,
            onRunStarted: cli.noteRun,
            ...(cli.events ? { events: cli.events } : {}),
            env: cli.env,
            checkLocalModel: cli.checkLocalModel,
            // The batch size and parallel are runFetch's to resolve, since
            // only it knows the local reviewer's own default; it hands them
            // back once they are parsed, before any run can start.
            onReportFacts: (facts) => {
              cli.report.context = { ...context, ...facts }
            },
            out: cli.out,
            err: cli.err,
            ui: cli.ui,
          },
          names,
          flags,
        ),
      )
    })
  withControlFile(
    withJsonEvents(cli, fetchCommand, {
      // A slug, a path or an address has no extension. The one that does, an
      // old core branch such as wp/6.9.x, is not worth refusing a file for.
      isArgument: (value) => extname(value) === '',
      instead: 'Put the flag after the projects, or name a file with an extension, as in --json-events=events.ndjson.',
    }),
  )

  const reviewCommand = program
    .command('review <files...>')
    .description('Audit submitted .po files and write out only the entries that need work')
    .option('--locale <locale>', `Review locale (${localeDefaultHelp(shown, true)})`)
    .option('--out-dir <dir>', 'Where to write the problems file (default: beside the input)')
    .option('--no-ai', 'Run the deterministic checks only, skipping AI adjudication')
    .option('--batch-size <n>', `Entries per AI batch (default: ${shown.batchSize})`)
    .option('--fresh', 'Ignore the cached verdicts for this file and review it again')
    .option('--requester <username>', 'The requester\'s wp.org username, for {username} in the reply template')
    .option('--template <name>', `Reply template to fill after the review (default: ${DEFAULT_TEMPLATE})`)
    .option('--parallel <n>', 'With several files: files to review at once, 1 to 8 (default: 1)')
    .option('--debug', DEBUG_HELP)
    .option('--send-report', SEND_REPORT_HELP)
    .addHelpText('after', ENVIRONMENT_HELP)
    .action(async (patterns: string[], flags: ReviewFlags) => {
      // expandFileArgs drops a file named twice, so two jobs never write one
      // output at the same time.
      let files = expandFileArgs(patterns)
      // A glob is how a multi-file review is usually called, and in a folder
      // reviewed once already it also matches the earlier outputs. Reviewing
      // those spends calls on the review itself, prints a requester message
      // for a file no contributor sent, and with --parallel can rewrite
      // foo-tr-repaired.po while another job reads it. The pickers refuse to
      // mark them for the same reason.
      //
      // Only what a glob found is left out. A file written out by name is
      // meant, whether it stands alone or beside others: this used to drop
      // every output once more than one file was given, and a project run
      // that named one phase's repaired file to have the rules check it had
      // it skipped with a hint nobody was waiting to read.
      if (files.length > 1) {
        const named = namedFiles(patterns)
        const outputs = files.filter((file) => isReviewOutput(file) && !named.has(resolve(file)))
        if (outputs.length === files.length) {
          throw new UsageError(
            `Every file matched is a review output (-repaired.po or -problems.po): ${outputs.join(', ')}. Name the submitted files instead.`,
          )
        }
        if (outputs.length > 0) {
          files = files.filter((file) => !outputs.includes(file))
          cli.err(hintLine(cli.ui.err, `Left out ${outputs.length === 1 ? 'a review output' : `${outputs.length} review outputs`}, which are not reviewed again: ${outputs.join(', ')}`))
        }
      }
      if (files.length > 1) {
        setExitCode(await runReviewMany(cli, files, flags))
        return
      }
      // Checked on one file too, so a typo in the flag is not accepted
      // silently and only found out on the day it is used with two.
      parseParallel(flags.parallel)
      const target = files[0]
      const config = cli.config()
      const { locale, fromHeader } = await resolveFileLocale(flags.locale, config, [target!])
      if (fromHeader) cli.err(hintLine(cli.ui.err, headerLocaleNotice(locale)))
      // Before anything else: a review must not run on rules the person
      // believes are in force when the file that says so cannot be read.
      loadLocaleRules(locale)
      // Settled before the run for the same reason: a --template that names
      // nothing is refused before any batch is paid for.
      const replyTemplate = resolveReplyTemplate(locale, flags.template)
      const batchSize = resolveBatchSize(config, flags.batchSize)
      // Started once the command line's own refusals are past, the locale,
      // the rules file, the template and the batch size, so a run that never
      // starts spawns no agy and is not kept alive by one. Every check above
      // is synchronous, so it still runs beside the rest of the setup and the
      // rules pass.
      const preflight = startProviderCheck(cli, flags.ai !== false)
      if (replyTemplate === undefined && flags.requester !== undefined) {
        cli.err(hintLine(cli.ui.err, `No reply template for ${locale}, so --requester is not used. Create one with: polyglots template edit ${locale}`))
      }
      warnUniversalOnly(cli, locale)
      const advice = batchAdvice(config.reviewProvider, batchSize)
      if (advice) cli.err(warnLine(cli.ui.err, advice))
      if (config.reviewProvider === 'local' && flags.ai !== false) {
        await warnAboutLocalReview(cli, resolveLocalTarget(config), batchSize, locale)
      }
      // Said once per run, before the header, so a person who set none long
      // ago and forgot is not left wondering why no agent ran.
      const noReviewer = config.reviewProvider === 'none'
      if (noReviewer && flags.ai !== false) {
        cli.err(hintLine(cli.ui.err, 'reviewProvider is none, so this review runs the rules only, with no AI.'))
      }
      const rulesOnly = flags.ai === false || noReviewer
      sayHeader(cli, 'review', target!, [
        ['locale', locale],
        ['review', rulesOnly ? 'rules only' : reviewerLabel(config, undefined)],
      ])
      const report = cli.events ? eventReporter(cli.events) : createReviewProgressReporter(cli.streams.stderr, cli.ui.err)
      // Only binds on a terminal. A piped or scheduled run has nobody to press
      // anything, and raw mode on a pipe would break it.
      const control = createRunControl()
      // Nor is there anybody to press one while a program reads the events.
      const unwatchKeys = cli.events
        ? () => {}
        : watchKeys(cli.streams.stdin, control, {
            onInterrupt: () => {
              unwatchKeys()
              process.kill(process.pid, 'SIGINT')
            },
          })
      const unsubscribe = control.subscribe((state: RunState) => report(controlEvent(state)))
      // After the subscription, so a word already in the file is told too.
      const unwatchFile = flags.controlFile === undefined ? () => {} : watchControlFile(flags.controlFile, control)
      const unwatchSignals = cli.stopRunsOnSignal()
      cli.report.context = {
        provider: rulesOnly ? 'rules' : config.reviewProvider,
        ...(rulesOnly ? {} : reportModel(config, undefined)),
        batchSize,
        sendWithoutAsking: flags.sendReport === true,
      }
      const summary = await cli.reviewFile({
        control,
        file: target!,
        locale,
        ...(flags.outDir ? { outDir: flags.outDir } : {}),
        ...(rulesOnly ? { noAi: true } : {}),
        batchSize,
        ...(flags.fresh ? { fresh: true } : {}),
        bin: agentBinOverride(config.reviewProvider, process.env),
        debug: debugEnabled({ ...(flags.debug === undefined ? {} : { flag: flags.debug }), config, env: cli.env }),
        onWarn: (line) => cli.err(warnLine(cli.ui.err, line)),
        ...(preflight === undefined ? {} : { preflight }),
        onRunStarted: noteRunOf(cli, target!, cli.events, reviewAgent(config.reviewProvider, rulesOnly)),
        onProgress: report,
      }).finally(() => {
        unwatchFile()
        unwatchSignals()
        unsubscribe()
        unwatchKeys()
        report.finish()
      })
      // The done event has the summary. The reply is left out on purpose: it is
      // built from the summary, and whoever reads the events chooses the
      // template and the requester after the run.
      if (cli.events) return
      // The requester message is the line to post back to whoever submitted
      // the translation. Printed rather than copied: a CLI run may be in a pipe
      // or a script, where reaching for the clipboard would be a side effect
      // nobody asked for.
      const wporgUsername = cli.config().wporgUsername
      const requesterMessage = buildReport(summary, wporgUsername) || undefined
      // The reply holds the requester message, so it is printed instead of it
      // (reviewSummary). Without a template, or on a stopped run, the message
      // is printed alone.
      const replyText =
        replyTemplate === undefined
          ? undefined
          : renderReply(
              { locale, name: replyTemplate, summary, wporgUsername, requester: normaliseRequester(flags.requester) },
              (f) => readFileSync(f, 'utf8'),
            )
      const summaryOpts = {
        ...(noReviewer ? { noReviewer: true } : {}),
        ...(replyText === undefined || replyTemplate === undefined ? {} : { reply: { name: replyTemplate, text: replyText } }),
      }
      for (const line of reviewSummary(cli.ui.out, summary, requesterMessage, summaryOpts)) cli.out(line)
    })
  withControlFile(withJsonEvents(cli, reviewCommand))

  program
    .command('setup')
    .description('Set polyglots up for a locale: locale, reviewer, glossary, memory and rules, doing only what is missing')
    .option('--locale <locale>', `Locale to set up (${localeDefaultHelp(shown)})`)
    .option('--provider <agent>', 'Review with this agent: claude, antigravity or codex')
    .option('--yes', 'Download the translation memory without asking, and ask nothing else')
    .option('--configure-agent', "Make antigravity's remaining setup without asking: register the tools with agy and allow them in its settings")
    .option('--json', 'Print the result as one JSON object on stdout')
    .addHelpText('after', '\nExits 0 when the locale, the reviewer and the glossary are ready, 1 when one of them is not, 2 on a usage error.')
    .action(async (flags: { locale?: string; provider?: string; yes?: boolean; json?: boolean; configureAgent?: boolean }) => {
      setExitCode(await runSetupCommand(cli, flags))
    })

  program
    .command('doctor')
    .description('Check which agent CLIs are installed, signed in and set up, without sending a prompt')
    .option('--json', 'Print the result as JSON')
    .option('--live', 'Also send one short prompt to each usable agent (spends a request on metered plans)')
    .addHelpText('after', '\nExits 1 when the configured review provider cannot be used (or, with --live, fails its prompt).')
    .action(async (flags: { json?: boolean; live?: boolean }) => {
      setExitCode(await runDoctor(cli, flags))
      // Only for a copy the website's installer made. Whoever used npm or git
      // knows how; this person pasted a line, perhaps months ago.
      const by = flags.json ? undefined : installedBy()
      if (by) cli.out(hintLine(cli.ui.out, `Installed in ${by.root}. To update, close polyglots and run: ${updateCommand()}`))
    })

  program
    .command('models')
    .description('List local model servers (Ollama, LM Studio, llama.cpp, vLLM) and the models they hold, without loading any')
    .option('--json', 'Print the result as JSON')
    .addHelpText(
      'after',
      [
        '',
        'Probes Ollama at ollama.baseUrl, LM Studio on localhost:1234 and llama.cpp on localhost:8080,',
        'plus any URL in localModelServers. The defaults are all on this machine; a configured URL may',
        'not be, and is asked because it was listed.',
        '',
        'Exits 1 when no server is up.',
      ].join('\n'),
    )
    .action(async (flags: { json?: boolean }) => {
      setExitCode(await runModels(cli, flags))
    })

  program
    .command('split <file>')
    .description('Cut a .po into numbered parts so each can be run and submitted on its own')
    .requiredOption('--size <n>', 'Entries per part, counted over the whole file')
    .option('--force', 'Write into a folder that already has files in it')
    .action(async (raw: string, flags: { size: string; force?: boolean }) => {
      const [target] = expandFileArgs([raw])
      const summary = await cli.splitPo({
        file: target!,
        size: parsePositiveInt('--size', flags.size),
        ...(flags.force ? { force: true } : {}),
      })
      const last = summary.parts[summary.parts.length - 1]
      // The last part's size is the one thing the arithmetic does not give
      // away, and it is what decides whether the tail is worth its own run.
      const tail = last && last.entries !== summary.size ? `, last ${last.entries}` : ''
      cli.out(okLine(cli.ui.out, `${summary.entries} entries into ${summary.parts.length} parts of ${summary.size}${tail}.`))
      cli.out(nextLine(cli.ui.out, `Wrote ${cli.ui.out.paint('path', summary.dir)}`))
      // Higher-numbered parts from an earlier, finer split look exactly like
      // work waiting to be submitted. Nothing is deleted, so they are named.
      if (summary.leftBehind.length > 0) {
        cli.err(warnLine(cli.ui.err, `Left alone, not part of this split: ${summary.leftBehind.join(', ')}`))
      }
    })

  program
    .command('lint <path>')
    .description('For plugin and theme developers: check the source strings for what translators cannot fix')
    .option('--strict', 'Exit 1 on warnings too, not only on errors')
    .option('--format <format>', 'text, json, or github (annotations for GitHub Actions)', 'text')
    .option('--source <dir>', 'For a .pot: the plugin or theme folder its references point into')
    .option('--config <file>', `Settings file to use instead of ${CONFIG_FILE}`)
    .option('--domain <domain>', 'For a folder: the text domain make-pot keeps, when there is no Text Domain header')
    .addHelpText(
      'after',
      [
        '',
        '<path> is a plugin or theme folder, made into a .pot with wp i18n make-pot, or a .pot file.',
        'Exit codes: 0 no errors, 1 errors (or warnings with --strict), 2 the lint did not start.',
        '',
        'Environment:',
        '  POLYGLOTS_WP_BIN  wp executable for make-pot (default: wp on PATH, else WP-CLI downloaded once and run with php)',
      ].join('\n'),
    )
    .action(async (target: string, flags: LintFlags) => {
      setExitCode(await runLint(cli, target, flags))
    })

  tm.command('export [file]')
    .description('Write the translation memory as TMX or .po (stdout when no file is given)')
    .option('--locale <locale>', `Memory locale (${localeDefaultHelp(shown)})`)
    .option('--format <format>', 'tmx or po (default: from the file name, else tmx)')
    .action(async (file: string | undefined, flags: { locale?: string; format?: string }) => {
      const locale = requireLocale(flags.locale, cli.config())
      const format = parseTmExportFormat(flags.format)
      const result = await cli.exportTm({ locale, ...(file ? { file } : {}), ...(format ? { format } : {}) })
      if (!result.file) {
        cli.streams.stdout.write(result.text)
        return
      }
      // The dropped count is the whole reason a .po export is not the default:
      // saying nothing would hand back a file holding less than it was asked for.
      const lost = result.dropped > 0 ? `, ${result.dropped} alternative wording(s) dropped` : ''
      cli.out(okLine(cli.ui.out, `Exported ${result.entries} translations (${locale}) to ${result.file}${lost}`))
    })

  const glossary = program.command('glossary').description('translate.wordpress.org glossary cache')
  glossary
    .command('sync')
    .description('Download the WordPress.org glossary for a locale into the local cache')
    .option('--locale <locale>', `Glossary locale (${localeDefaultHelp(shown)})`)
    .action(async (flags: { locale?: string }) => {
      const locale = requireLocale(flags.locale, cli.config())
      const result = await cli.syncGlossary({ locale })
      cli.out(okLine(cli.ui.out, syncedLine(result, locale)))
      for (const r of result.removed) cli.out(`  ${removedEditLine(r)}`)
    })
  glossary
    .command('export [file]')
    .description('Write the cached glossary as a Poedit-compatible CSV (stdout when no file is given)')
    .option('--locale <locale>', `Glossary locale (${localeDefaultHelp(shown)})`)
    .option('--delimiter <char>', 'Column separator, ";" or "," (default: ;)')
    .action(async (file: string | undefined, flags: { locale?: string; delimiter?: string }) => {
      const locale = requireLocale(flags.locale, cli.config())
      const delimiter = parseCsvDelimiter(flags.delimiter ?? ';')
      const result = await cli.exportGlossary({ locale, file, delimiter })
      if (result.file) cli.out(okLine(cli.ui.out, `Exported ${result.entries} glossary terms (${locale}) to ${result.file}`))
      else cli.streams.stdout.write(result.csv)
    })
  glossary
    .command('edit')
    .description('Edit the glossary, or a glossary CSV, in the browser; local edits survive a sync')
    .option('--locale <locale>', `Glossary locale (${localeDefaultHelp(shown)}; for --csv, default: the file's header)`)
    .option('--csv <file>', 'Edit this CSV instead of the polyglots glossary; created on the first save if missing')
    .action(async (flags: { locale?: string; csv?: string }) => {
      // A CSV names its own locale, so --locale is only passed on when given;
      // polyglots.db has one glossary per locale and needs one named.
      const source =
        flags.csv === undefined
          ? { kind: 'db' as const, locale: requireLocale(flags.locale, cli.config()) }
          : { kind: 'csv' as const, file: flags.csv, ...(flags.locale === undefined ? {} : { locale: parseLocaleArg(flags.locale) }) }
      const onError = (err: Error) => cli.err(errorLine(cli.ui.err, `glossary editor: ${err.message}`))
      const end = await cli.editGlossary({ source, onError, openBrowser: cli.openBrowser }, (serving) => {
        cli.out(okLine(cli.ui.out, editorReadyLine(serving)))
        if (!serving.opened) cli.err(hintLine(cli.ui.err, 'No browser opened here; open the address above in yours.'))
      })
      // Closed by the page or the idle wait: the address is dead now, and
      // the person may come back to a tab that cannot save.
      if (end === 'closed') {
        // Shell-quoted, so a CSV path can be pasted back as it is. Quoted
        // whenever it holds anything outside a plain set, rather than only
        // when it holds a character known to be special: a list of specials
        // missed ; & ( ) * ~ # and others, and a missed one runs as syntax.
        const arg = (v: string) => (/^[A-Za-z0-9_./-]+$/.test(v) ? v : `'${v.replace(/'/g, `'\\''`)}'`)
        const again = [
          'polyglots glossary edit',
          ...(flags.csv === undefined ? [] : ['--csv', arg(flags.csv)]),
          ...(flags.locale === undefined ? [] : ['--locale', arg(flags.locale)]),
        ]
        cli.out(okLine(cli.ui.out, `The glossary editor closed. Reopen it with: ${again.join(' ')}`))
      } else {
        cli.out(okLine(cli.ui.out, 'Stopped'))
      }
    })
  glossary
    .command('import <file>')
    .description("Load a reviewed glossary CSV as local edits; the CSV's terms replace the glossary's")
    .option('--locale <locale>', "Glossary locale (default: the file's header)")
    .action(async (file: string, flags: { locale?: string }) => {
      const locale = flags.locale === undefined ? {} : { locale: parseLocaleArg(flags.locale) }
      const result = await cli.importGlossary({ file, ...locale })
      if (result.notice !== undefined) cli.err(warnLine(cli.ui.err, result.notice))
      cli.out(okLine(cli.ui.out, importedLine(result)))
    })

  program
    .command('stats')
    .description('Open review statistics in the browser, or write them to a self-contained HTML page')
    .option('--out <file>', `Write a standalone copy instead of serving (default off a terminal: ${DEFAULT_STATS_FILE})`)
    .option('--since <date>', 'Only count reviews started on or after this date, e.g. 2026-09-01')
    .option('--no-open', 'Serve without opening the browser; the URL is printed either way')
    .action(async (flags: { out?: string; since?: string; open: boolean }) => {
      const since = flags.since ? { since: flags.since } : {}
      // Off a terminal (cron, a pipe) there is no one to open a browser for
      // and no Ctrl+C to stop a server, so it writes the file, as it did
      // before the page was served. Scripts that relied on that keep working.
      if (flags.out || cli.streams.stdout.isTTY !== true) {
        const result = await cli.writeStats({ ...(flags.out ? { out: flags.out } : {}), ...since })
        // Saying "nothing recorded yet" while the page holds real translate
        // numbers would send the user to look at a page they think is empty, so
        // the summary checks both before saying it.
        for (const line of statsSummary(cli.ui.out, result)) cli.out(line)
        return
      }
      const onError = (err: Error) => cli.err(errorLine(cli.ui.err, `stats server: ${err.message}`))
      let shared = false
      await cli.serveStats({ ...since, open: flags.open, onError }, ({ url, opened, summary, portInUse, sharedWith }) => {
        shared = sharedWith !== undefined
        if (portInUse !== undefined) cli.err(warnLine(cli.ui.err, portInUseWarning(portInUse, Number(new URL(url).port))))
        for (const line of statsServingSummary(cli.ui.out, summary, url, opened, sharedWith)) cli.out(line)
      })
      if (!shared) cli.out(okLine(cli.ui.out, 'Stopped'))
    })

  program
    .command('serve')
    .description('Run the web interface on this computer, or use the one that already runs')
    .option('--port <number>', `Port on 127.0.0.1 (default: ${SERVE_PORT}); the browser keeps the app and its settings by port`)
    .option('--open', 'Open it in the browser, signed in')
    .option('--stop', 'Stop the web interface that runs; refused while it has a run going')
    .option('--no-idle-stop', 'Keep running; by default it stops after 30 minutes with no page open and no run going')
    .action(async (flags: { port?: string; open?: true; stop?: true; idleStop: boolean }) => {
      const { port, ...rest } = flags
      const code = await cli.serve(
        { ...rest, ...(port === undefined ? {} : { port: parseServePort(port) }) },
        {
          probe: probeServer,
          start: startServe,
          openBrowser: cli.openBrowser,
          out: (line) => cli.out(okLine(cli.ui.out, line)),
          err: (line) => cli.err(errorLine(cli.ui.err, line)),
        },
      )
      setExitCode(code)
    })

  const usage = program.command('usage-stats').description('Opt-in anonymous usage totals: see what is sent, or forget the install id')
  usage
    .command('show')
    .description('Print exactly what the next weekly send carries')
    .action(() => usageStatsShow(cli))
  usage
    .command('reset')
    .description('Forget the install id; a new one is made at the next send')
    .action(() => {
      const removed = resetUsageState()
      cli.out(okLine(cli.ui.out, removed ? 'Install id forgotten. Totals already sent stay counted under the old one.' : 'There was no install id to forget.'))
    })

  const cfg = program.command('config').description('Settings and API keys')
  cfg
    .command('get [key]')
    .description('Show a setting, or all settings (API keys are masked)')
    .action((key?: string) => configGet(cli, key))
  cfg
    .command('set <key> <value>')
    .description(`Change a setting (${SETTABLE_KEYS})`)
    .action(async (key: string, value: string) => configSet(cli, key, value))
  cfg
    .command('add-name <name>')
    .description('Add a proper noun the title-case check should never flag (places, people, institutions)')
    .option('--locale <locale>', `Locale the name belongs to (${localeDefaultHelp(shown)})`)
    .action(async (name: string, flags: { locale?: string }) => {
      const locale = requireLocale(flags.locale, cli.config())
      setExitCode(await configAddName(cli, name, locale))
    })
  cfg
    .command('list-names')
    .description('List the proper nouns of a locale, numbered for remove-name')
    .option('--locale <locale>', `Locale to list (${localeDefaultHelp(shown)})`)
    .action((flags: { locale?: string }) => {
      setExitCode(configListNames(cli, requireLocale(flags.locale, cli.config())))
    })
  cfg
    .command('remove-name <items...>')
    .description('Remove proper nouns by their list-names number or by the name itself')
    .option('--locale <locale>', `Locale the names belong to (${localeDefaultHelp(shown)})`)
    .action(async (items: string[], flags: { locale?: string }) => {
      setExitCode(await configRemoveNames(cli, items, requireLocale(flags.locale, cli.config())))
    })
  cfg
    .command('set-key <name> [value]')
    .description('Store DEEPL_API_KEY or OPENAI_API_KEY; omit the value to read it from stdin')
    .action(async (name: string, value?: string) => {
      setExitCode(await configSetKey(cli, name, value))
    })

  return program
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function exitCodeFor(cli: Cli, error: unknown): number {
  if (error instanceof CommanderError) {
    return error.exitCode === 0 ? EXIT_OK : EXIT_USAGE
  }
  if (error instanceof UsageError) {
    cli.fail(error.message)
    return EXIT_USAGE
  }
  cli.fail(errorMessage(error))
  return EXIT_ERROR
}

// The commands that start a usage send: the ones that do the work being
// counted, and the interactive app. Not config, so turning the setting on
// sends nothing until the next real command; not usage-stats, so looking at
// the payload never sends it; not help or --version.
const SENDS_USAGE = new Set(['review', 'translate', 'fetch', 'stats', 'tm', 'glossary', 'split'])

function startsUsageSend(argv: string[]): boolean {
  if (argv.length === 0) return true
  return SENDS_USAGE.has(argv[0]!) && !argv.includes('--help') && !argv.includes('-h')
}

function usageStatsShow(cli: Cli): void {
  // process.env, not the injected one: that exists for colour, and
  // DO_NOT_TRACK has to be read where the send reads it.
  const config = cli.config()
  const status = usageStatus(config, process.env)
  const payload = previewUsagePayload({ config, env: process.env })
  const say: Record<typeof status, string> = {
    on: `On. This is what the next weekly send carries; nothing else leaves this machine. The install id is kept in ${usageStateFile()}.`,
    off: 'Off: nothing is sent. Turned on, this is what would be: polyglots config set usageStats on',
    unanswered: 'Off, never turned on: nothing is sent. Turned on, this is what would be: polyglots config set usageStats on',
    'do-not-track': 'Off because DO_NOT_TRACK is set, whatever usageStats says: nothing is sent. This is what would be.',
  }
  cli.err(hintLine(cli.ui.err, say[status]))
  cli.out(JSON.stringify(payload, null, 2))
}

/**
 * Starts the daily update check for the same commands that start a usage
 * send, when stderr is a terminal: the notice goes there, and a run whose
 * stderr is piped or captured has nobody reading it as it happens. The
 * environment is the injected one, so tests and the website's demos decide
 * CI and NO_UPDATE_NOTIFIER for themselves.
 */
function startUpdateCheck(cli: Cli, argv: string[], deps: CliDeps): UpdateCheck | undefined {
  try {
    if (!startsUsageSend(argv) || cli.streams.stderr.isTTY !== true) return undefined
    if (!updateCheckEnabled(cli.config(), deps.env ?? process.env)) return undefined
    const check: UpdateCheck = { promise: (deps.checkUpdate ?? checkForUpdate)() }
    check.promise = check.promise.then(
      (latest) => (check.latest = latest),
      () => undefined,
    )
    return check
  } catch {
    // An unreadable config, or a check that throws, has no business failing
    // a command; the command reports the config itself.
    return undefined
  }
}

interface UpdateCheck {
  promise: Promise<string | undefined>
  // Set once the check has answered. Read at the end without waiting: a check
  // still out then is dropped, and the next command reads what it saved.
  latest?: string | undefined
}

/**
 * Starts the daily glossary freshness check under the same conditions as the
 * update check, and the same switch: both only ask a server whether there is
 * news, and a second setting would be one more thing to find.
 */
function startGlossaryCheck(cli: Cli, argv: string[], deps: CliDeps): GlossaryCheck | undefined {
  try {
    if (!startsUsageSend(argv) || cli.streams.stderr.isTTY !== true) return undefined
    if (!updateCheckEnabled(cli.config(), deps.env ?? process.env)) return undefined
    const check: GlossaryCheck = { promise: (deps.checkGlossary ?? checkGlossaries)() }
    check.promise = check.promise.then(
      (stale) => (check.stale = stale),
      () => [],
    )
    return check
  } catch {
    return undefined
  }
}

interface GlossaryCheck {
  // Handed to the app, whose home lists the stale locales with a key to sync
  // them. Never rejects: a failed check reads as nothing stale.
  promise: Promise<StaleGlossary[]>
  // Set once the check has answered; read at the end without waiting.
  stale?: StaleGlossary[]
}

function sayGlossary(cli: Cli, check: GlossaryCheck | undefined): void {
  if (cli.events) return
  // Read again here: a sync during the command, glossary sync itself or the
  // app's menu, has made the check's answer out of date.
  for (const glossary of stillStale(check?.stale ?? [])) {
    cli.err(cli.ui.err.paint('warn', `${cli.ui.err.glyphs.warn} ${glossaryNotice(glossary)}`))
  }
}

function sayUpdate(cli: Cli, check: UpdateCheck | undefined): void {
  // News for a person at a terminal, and no part of the run the events tell.
  if (cli.events || check?.latest === undefined) return
  // Yellow throughout, not only the glyph as messages.ts does elsewhere: this
  // is the one line meant to be noticed after a run's own output.
  cli.err(cli.ui.err.paint('warn', `${cli.ui.err.glyphs.warn} ${updateNotice(check.latest)}`))
}

/**
 * The problem report offer, once the command has said everything else it had
 * to say. Here rather than in each command so every way a command ends, a
 * return, a stopped run or a throw, reaches it, and once per command, so a
 * batch of files is one offer. It never changes the exit code: whatever
 * happens here happens after the run, whose outcome the code already states.
 */
async function offerReport(cli: Cli): Promise<void> {
  const { runIds, context } = cli.report
  if (runIds.length === 0 || context === undefined) return
  try {
    await offerProblemReport(
      {
        config: cli.config,
        sendReport: cli.sendReport,
        providerVersion: cli.providerVersion,
        ask: (question) => ask(cli.streams, question, false),
        ui: cli.ui,
        err: cli.err,
      },
      runIds,
      // Nobody is asked while events are written: the question is text, and
      // --send-report has answered it already where someone wants it sent.
      { ...context, interactive: cli.events === undefined && cli.streams.stdin.isTTY === true && cli.streams.stderr.isTTY === true },
    )
  } catch (error) {
    cli.err(warnLine(cli.ui.err, `No problem report was offered: ${errorMessage(error)}`))
  }
}

export async function main(argv: string[], deps: CliDeps = {}): Promise<number> {
  const cli = createCli(deps)
  const exitCode = await runCommand(cli, argv, deps)
  // Out here, past every way a command ends and all it says on the way out,
  // the --send-report line included, so that nothing can follow it. `done`
  // cannot mark the end of a job: a failed run has none, several files have
  // one each, and a command can still fail after it. Named apart from `item-end`,
  // the end of one file of a batch.
  cli.events?.write({ type: 'exit', code: exitCode })
  return exitCode
}

async function runCommand(cli: Cli, argv: string[], deps: CliDeps): Promise<number> {
  let exitCode = EXIT_OK
  const update = startUpdateCheck(cli, argv, deps)
  const glossary = startGlossaryCheck(cli, argv, deps)
  // Started, never awaited: it reads the setting itself and does nothing when
  // off, and a request still out when the command ends dies with the process.
  if (startsUsageSend(argv)) {
    try {
      ;(deps.sendUsage ?? (() => void sendUsageInBackground()))()
    } catch {
      // A usage send has no business failing a command.
    }
  }
  // This runs before the command line is parsed, so whether its lines are
  // events is not known yet. An argv that names the flag has them held until
  // startEvents takes them; when it never comes (the flag on a command that
  // has none), they are said once the command has ended.
  const hold = argv.some((arg) => arg === '--json-events' || arg.startsWith('--json-events='))
  await moveNamesOutOfConfig(cli, hold ? (line) => void cli.heldForEvents.push(line) : (line) => cli.err(line()))
  try {
    if (argv.length === 0) {
      await cli.runTui({
        ...(update === undefined ? {} : { update: update.promise }),
        ...(glossary === undefined ? {} : { glossary: glossary.promise }),
      })
      sayUpdate(cli, update)
      sayGlossary(cli, glossary)
      return EXIT_OK
    }
    await buildProgram(cli, (code) => (exitCode = code)).parseAsync(argv, { from: 'user' })
    await offerReport(cli)
    sayUpdate(cli, update)
    sayGlossary(cli, glossary)
    return exitCode
  } catch (error) {
    const code = exitCodeFor(cli, error)
    // After the error line, so the run that threw is offered the way one
    // that gave a batch up is, below what went wrong.
    await offerReport(cli)
    sayUpdate(cli, update)
    sayGlossary(cli, glossary)
    return code
  } finally {
    for (const line of cli.heldForEvents) cli.err(line())
  }
}

// Once, before any command reads a list: the names config add-name kept in
// config.json move into each locale rules file (src/rules/legacy-names.ts).
// Said on stderr, so a script reading stdout sees the command's own output.
// Never fails the command: a locale that could not move keeps working from
// config.json, and the next command tries again. A config.json that cannot be
// read at all is passed over in silence: the commands that need it report it,
// and --help, which does not, must keep working without a word about it.
async function moveNamesOutOfConfig(cli: Cli, say: (line: () => string) => void): Promise<void> {
  let result: Awaited<ReturnType<typeof moveLegacyProperNouns>>
  try {
    result = await moveLegacyProperNouns()
  } catch {
    return
  }
  for (const m of result.moved) say(() => okLine(cli.ui.err, `Moved ${m.count} proper noun${m.count === 1 ? '' : 's'} for ${m.locale} from config.json to ${m.path}.`))
  for (const k of result.kept) say(() => warnLine(cli.ui.err, `Kept the ${k.locale} proper nouns in config.json: ${k.error}`))
}

function isEntryPoint(): boolean {
  const script = process.argv[1]
  if (!script) return false
  try {
    return realpathSync(script) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isEntryPoint()) {
  ignoreClosedPipe([process.stdout, process.stderr])
  // As bin.ts does, for an install linked straight to this file. Not inside
  // main, which tests and the website's demos call with an environment of
  // their own making.
  addInstallDirs(process.env, process.platform, homedir())
  process.exitCode = await main(process.argv.slice(2))
}

function stopOwnRunsInJobsDb(): number {
  const db = openJobsDb()
  try {
    return stopOwnRuns(db)
  } finally {
    db.close()
  }
}
