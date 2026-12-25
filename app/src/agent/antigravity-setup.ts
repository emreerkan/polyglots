import { constants, copyFileSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { excerpt } from '../logs/excerpt.js'
import { findOnPath } from '../spawn-plan.js'
import { normalizeLocale } from '../tmx/parse.js'
import type { Locale } from '../types.js'
import { defaultExec } from './discover.js'
import {
  ANTIGRAVITY_RULES,
  antigravityRuleCovers,
  antigravityRuleSetup,
  antigravityServerSetup,
  antigravitySettingsFile,
  resolveAgentBin,
  type ProbeExec,
  type SetupStatus,
} from './providers.js'
import { childEnv } from './run.js'

// What antigravity still needs before it can review, filled in for this
// machine: the exact agy command with this Node and this server.js, and the
// exact rules to add to its settings. Before this, setup and doctor said
// "missing ... (see <docs URL>)", and the docs page gave a command built from
// $(command -v node) and $(npm root -g), which only bash understands. A
// locale representative on Windows pasted that into PowerShell and got
// nowhere, while polyglots knew both paths all along.
//
// Pure apart from reading agy's two files: it decides nothing and writes
// nothing, so setup, doctor and later the app can all show the same plan, and
// the launch is passed in so a test or a website demo gets the same text on
// every machine.

export type ServerState = 'ok' | 'missing' | 'pinned-locale' | 'unknown'

export interface AntigravityPlanInput {
  home: string
  // What would start the server: serverLaunch() in src/mcp/config.ts.
  launch: { command: string; args: string[] }
  platform: NodeJS.Platform
  // Injected for tests; resolves a per-shell Node path to the installation
  // behind it.
  realpath?: (path: string) => string
}

export interface AntigravityPlan {
  server: {
    state: ServerState
    detail?: string
    // The whole command, `agy` first. Display it with commandLine.
    argv: string[]
    // The locale the existing registration names, when it names one.
    registeredLocale?: string
    // Set when what argv registers will stop existing: a Node that lives as
    // long as this shell, or a polyglots run from npx's cache. Either way the
    // command is shown but not run for the person.
    launchWarning?: string
  }
  rules: {
    state: SetupStatus['state']
    detail?: string
    // The allow-rules to add; empty when none are missing or the file could
    // not be read.
    missing: string[]
    file: string
    // { permissions: { allow: missing } }, to merge into file.
    json: string
  }
}

/** One thing for the person to do, in the order given. */
export interface FixStep {
  title: string
  command?: string
  file?: string
  json?: string
}

// fnm links each shell's Node from a folder named for that shell's pid, which
// is removed when the shell exits; version-manager shims are scripts that pick
// a Node by the folder they run in. Either, registered with agy, works today
// and silently starts no tools after the next reboot.
const PER_SHELL = /[\\/](?:fnm_multishells|shims)[\\/]/

// `npx polyglots`, which getting-started offers for a first look, runs the
// package from a cache folder named for a hash of the request:
// ~/.npm/_npx/<hash> or %LOCALAPPDATA%\npm-cache\_npx\<hash>. Registered with
// agy, that server.js works until npm cleans its cache or a newer version
// lands under a new hash, and then agy starts no tools and says nothing,
// while setup had reported success. Only a global install has a path that
// stays.
const NPX_CACHE = /[\\/]_npx[\\/]/

export function antigravityPlan(input: AntigravityPlanInput): AntigravityPlan {
  const node = stableNode(input.launch.command, input.realpath ?? realpathSync)
  const argv = ['agy', 'mcp', 'add', 'polyglots', node.path, ...input.launch.args]
  const cached = input.launch.args.find((arg) => NPX_CACHE.test(arg))
  const warnings = [
    ...(node.warning === undefined ? [] : [node.warning(input.platform)]),
    ...(cached === undefined
      ? []
      : [`${cached} is in npx's cache, which npm can empty at any time. Install polyglots with npm install -g polyglots, then run polyglots setup again.`]),
  ]
  return {
    server: {
      ...serverState(input.home),
      argv,
      ...(warnings.length === 0 ? {} : { launchWarning: warnings.join(' ') }),
    },
    rules: rulesState(input.home),
  }
}

function serverState(home: string): Pick<AntigravityPlan['server'], 'state' | 'detail' | 'registeredLocale'> {
  const reading = antigravityServerSetup(home)
  // No mcp_config.json is a fresh agy with nothing registered, not a file we
  // could not make sense of.
  if (reading.absent) return { state: 'missing', detail: 'the polyglots MCP server is not registered' }
  if (reading.state !== 'ok') return { state: reading.state, ...(reading.detail === undefined ? {} : { detail: reading.detail }) }
  // Earlier versions registered the tools with a locale, believing agy had no
  // way to pass one per run. It does, its own environment (see spawnAgent),
  // but a value in the registration wins over that one, so a run in any other
  // locale would look up the wrong glossary. The same locale is flagged too:
  // it is right today and wrong at the first --locale.
  if (reading.locale !== undefined) {
    return {
      state: 'pinned-locale',
      detail: `the polyglots MCP server is registered for ${reading.locale} only`,
      registeredLocale: reading.locale,
    }
  }
  return { state: 'ok' }
}

/**
 * What to say before a run whose lookups would answer in another locale,
 * because an older registration names one. Said rather than refused: the
 * prompt still carries the right glossary terms and exact memory matches, and
 * a run stopped over an old registration is worse than one that says so.
 */
export function pinnedLocaleWarning(home: string, locale: Locale): string | undefined {
  const registered = antigravityServerSetup(home).locale
  if (registered === undefined || normalizeLocale(registered) === normalizeLocale(locale)) return undefined
  return `Antigravity's polyglots tools are registered for one locale, so its lookups answer in ${registered}, not ${locale}. To fix it once for every locale: polyglots setup --locale ${locale} --provider antigravity`
}

function rulesState(home: string): AntigravityPlan['rules'] {
  const file = antigravitySettingsFile(home)
  const reading = antigravityRuleSetup(home)
  // A missing settings.json allows nothing, so all three are needed, and the
  // step says to create the file.
  const missing = reading.absent ? [...ANTIGRAVITY_RULES] : (reading.missingRules ?? [])
  const state = reading.absent ? 'missing' : reading.state
  const detail = state === 'missing' ? `missing permission rules: ${missing.join(', ')}` : reading.detail
  return {
    state,
    ...(detail === undefined ? {} : { detail }),
    missing,
    file,
    json: JSON.stringify({ permissions: { allow: missing } }, null, 2),
  }
}

function stableNode(command: string, realpath: (path: string) => string): { path: string; warning?: (platform: NodeJS.Platform) => string } {
  if (!PER_SHELL.test(command)) return { path: command }
  let resolved = command
  try {
    resolved = realpath(command)
  } catch {
    // Kept as it is; the warning below says what to use instead.
  }
  if (!PER_SHELL.test(resolved)) return { path: resolved }
  return {
    path: command,
    warning: (platform) =>
      `${command} exists only while this shell is open. Use the path of the Node installation instead, ${fnmHint(platform)}.`,
  }
}

function fnmHint(platform: NodeJS.Platform): string {
  if (platform === 'win32') return 'with fnm %APPDATA%\\fnm\\node-versions\\<version>\\installation\\node.exe'
  if (platform === 'darwin') return 'with fnm ~/Library/Application Support/fnm/node-versions/<version>/installation/bin/node'
  return 'with fnm ~/.local/share/fnm/node-versions/<version>/installation/bin/node'
}

// A word that every shell reads as itself. Anything else, a path above all, is
// put in double quotes: the one quoting bash, zsh, PowerShell and cmd all
// read the same way. Single quotes are literal in bash but not in cmd, and a
// backslash escape means something different in each, so neither is used.
const PLAIN = /^[A-Za-z0-9_.,:=@+-]+$/

/** argv as one line to paste into any of the shells a person is likely to have open. */
export function commandLine(argv: readonly string[]): string {
  return argv.map((arg) => (PLAIN.test(arg) ? arg : `"${arg}"`)).join(' ')
}

/**
 * The plan as steps for a person, in the order they should be done. Empty
 * when nothing is left to do. A part that could not be read gives no step:
 * there is nothing certain to tell them, and doctor already notes it.
 */
export function antigravityFixSteps(plan: AntigravityPlan): FixStep[] {
  const steps: FixStep[] = []
  const { server, rules } = plan
  if (server.state === 'missing') {
    steps.push({ title: 'Register the polyglots tools with agy:', command: commandLine(server.argv) })
  } else if (server.state === 'pinned-locale') {
    steps.push({
      title: `Register the polyglots tools again, for every locale (they are registered for ${server.registeredLocale} only):`,
      command: commandLine(server.argv),
    })
  }
  if ((server.state === 'missing' || server.state === 'pinned-locale') && server.launchWarning !== undefined) {
    steps.push({ title: server.launchWarning })
  }
  if (rules.state === 'missing' && rules.missing.length > 0) {
    steps.push({
      title: 'Allow the three polyglots tools: add these to permissions.allow in this file, creating it if it does not exist, and change nothing else in it:',
      file: rules.file,
      json: rules.json,
    })
  }
  return steps
}

// Doing the plan, for a person who said yes to it: setup --configure-agent,
// setup's question in a terminal, or the apply key in the app. Until this,
// polyglots printed what to change in agy's configuration and left the
// change to the person, on the grounds that the files are agy's and not
// ours. That left a locale representative typing JSON into a file they had
// never opened, for a change polyglots could have made exactly, so it now
// makes it, asked first, and only these two changes.
//
// The server is registered through agy itself, never by writing
// mcp_config.json: that file is shared with the other Gemini tools, and its
// format is agy's to change. agy mcp add replaces the whole entry of that
// name, its env included, so a registration that names a locale or another
// Node is replaced by the same one command and no remove is needed first. The rules are merged into
// settings.json by hand, since agy has no command for them; the merge adds
// the missing allow-rules and nothing else, and keeps a copy of the file it
// changed.

export interface AntigravityApplyDeps {
  home: string
  exec: ProbeExec
  // The agy to run: discovery's resolved path, so on Windows the .cmd shim
  // goes through the spawn plan's shell quoting like every other agy call.
  bin: string
  env: NodeJS.ProcessEnv
  // Injected for tests: names the backup.
  now?: () => Date
}

export type ApplyState = 'done' | 'skipped' | 'failed'

export interface AntigravityApplyResult {
  server: { state: ApplyState; detail?: string }
  rules: { state: ApplyState; file: string; detail?: string; backup?: string }
}

// agy mcp add only writes a file; anything near this long is agy waiting on
// something, and the person is watching a spinner meanwhile.
const ADD_TIMEOUT_MS = 30_000

export async function applyAntigravitySetup(plan: AntigravityPlan, deps: AntigravityApplyDeps): Promise<AntigravityApplyResult> {
  const file = antigravitySettingsFile(deps.home)
  return { server: await applyServer(plan, deps), rules: { file, ...applyRules(file, deps) } }
}

/** The real agy, as discovery would find it, for the CLI and the app. */
export function localApplyDeps(home: string, env: NodeJS.ProcessEnv = process.env): AntigravityApplyDeps {
  const { bin } = resolveAgentBin('antigravity', env)
  return { home, exec: defaultExec, bin: findOnPath(bin, env) ?? bin, env: childEnv(env) }
}

async function applyServer(plan: AntigravityPlan, deps: AntigravityApplyDeps): Promise<AntigravityApplyResult['server']> {
  const { server } = plan
  if (server.state !== 'missing' && server.state !== 'pinned-locale') {
    return { state: 'skipped', ...(server.state === 'unknown' && server.detail !== undefined ? { detail: server.detail } : {}) }
  }
  // Registered, a Node that disappears with this shell, or a server.js in
  // npx's cache, would read as done today and start no tools after the next
  // reboot or cache clean. The person is told what to do instead; registering
  // it is left to them.
  if (server.launchWarning !== undefined) return { state: 'failed', detail: server.launchWarning }
  const result = await deps.exec(deps.bin, server.argv.slice(1), { timeoutMs: ADD_TIMEOUT_MS, env: deps.env })
  if (result.code === 0) return { state: 'done' }
  const said = excerpt((result.stderr || result.stdout).trim(), 300)
  const why = result.timedOut ? `agy mcp add did not finish in ${ADD_TIMEOUT_MS / 1000}s` : `agy mcp add exited ${result.code ?? 'without a code'}`
  return { state: 'failed', detail: said === '' ? why : `${why}: ${said}` }
}

function applyRules(file: string, deps: AntigravityApplyDeps): Omit<AntigravityApplyResult['rules'], 'file'> {
  // Read again here rather than taken from the plan: the plan was read when
  // it was shown, and the person may have edited the file since.
  let raw: string | undefined
  try {
    raw = readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as { code?: unknown }).code !== 'ENOENT') return { state: 'failed', detail: `could not read ${file}: ${message(err)}` }
  }
  let parsed: Record<string, unknown> = {}
  if (raw !== undefined) {
    // Refused rather than repaired: a file agy cannot parse either is the
    // person's to mend, and rewriting it would drop whatever they meant by it.
    let value: unknown
    try {
      value = JSON.parse(raw)
    } catch {
      return { state: 'failed', detail: `${file} is not valid JSON, so it was left as it is` }
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { state: 'failed', detail: `${file} is not a JSON object, so it was left as it is` }
    }
    parsed = value as Record<string, unknown>
  }
  const permissions = parsed.permissions ?? {}
  if (typeof permissions !== 'object' || permissions === null || Array.isArray(permissions)) {
    return { state: 'failed', detail: `permissions in ${file} is not an object, so it was left as it is` }
  }
  const allow = (permissions as { allow?: unknown }).allow ?? []
  if (!Array.isArray(allow)) return { state: 'failed', detail: `permissions.allow in ${file} is not a list, so it was left as it is` }
  const given = allow.filter((rule): rule is string => typeof rule === 'string')
  const missing = ANTIGRAVITY_RULES.filter((rule) => !given.some((g) => antigravityRuleCovers(g, rule)))
  if (missing.length === 0) return { state: 'skipped' }
  // Spread in place, so every other key, deny and toolPermission among them,
  // keeps its value and its position, and a diff of the file shows the rules
  // added and nothing else. Never anything wider than the three tools: the
  // agent reads contributors' text, and a rule here is a permission it keeps
  // in the person's own agy sessions too.
  const next = { ...parsed, permissions: { ...permissions, allow: [...allow, ...missing] } }
  let backup: string | undefined
  try {
    mkdirSync(dirname(file), { recursive: true })
    let mode: number | undefined
    if (raw !== undefined) {
      mode = statSync(file).mode & 0o777
      // A colon is not allowed in a Windows file name, and the milliseconds
      // keep two runs in one second from refusing over the copy's name.
      backup = `${file}.polyglots-bak-${(deps.now ?? (() => new Date()))().toISOString().replace(/[:.]/g, '-')}`
      copyFileSync(file, backup, constants.COPYFILE_EXCL)
    }
    // Written aside and renamed, as tui.json is, so a crash mid-write leaves
    // the old file rather than half of the new one.
    const tmp = `${file}.${process.pid}.tmp`
    try {
      writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', mode === undefined ? undefined : { mode })
      renameSync(tmp, file)
    } finally {
      rmSync(tmp, { force: true })
    }
  } catch (err) {
    return { state: 'failed', detail: `could not write ${file}: ${message(err)}`, ...(backup === undefined ? {} : { backup }) }
  }
  return { state: 'done', detail: `added ${missing.join(', ')} to ${file}`, ...(backup === undefined ? {} : { backup }) }
}

/** What an apply did, one line per change, for setup's output and the app. */
export function applyResultLines(result: AntigravityApplyResult): string[] {
  const lines: string[] = []
  const { server, rules } = result
  if (server.state === 'done') lines.push('Registered the polyglots tools with agy.')
  else if (server.state === 'failed') lines.push(`Could not register the polyglots tools with agy: ${server.detail ?? 'no reason given'}`)
  if (rules.state === 'done') lines.push(`Allowed the polyglots tools in ${rules.file}.`)
  else if (rules.state === 'failed') lines.push(`Could not allow the polyglots tools: ${rules.detail ?? 'no reason given'}`)
  if (rules.backup !== undefined) lines.push(`The file as it was is kept at ${rules.backup}.`)
  return lines
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))
