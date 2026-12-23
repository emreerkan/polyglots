import { realpathSync } from 'node:fs'
import { normalizeLocale } from '../tmx/parse.js'
import type { Locale } from '../types.js'
import {
  ANTIGRAVITY_RULES,
  antigravityRuleSetup,
  antigravityServerSetup,
  antigravitySettingsFile,
  type SetupStatus,
} from './providers.js'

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

export type ServerState = 'ok' | 'missing' | 'stale-locale' | 'unknown'

export interface AntigravityPlanInput {
  home: string
  locale: Locale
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
    // The locale the existing registration passes, when it is another one.
    registeredLocale?: string
    // Set when the Node path will stop existing once this shell closes.
    nodeWarning?: string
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

export function antigravityPlan(input: AntigravityPlanInput): AntigravityPlan {
  const locale = normalizeLocale(input.locale)
  const node = stableNode(input.launch.command, input.realpath ?? realpathSync)
  const argv = ['agy', 'mcp', 'add', '--env', `POLYGLOTS_LOCALE=${locale}`, 'polyglots', node.path, ...input.launch.args]
  return {
    server: {
      ...serverState(input.home, locale),
      argv,
      ...(node.warning === undefined ? {} : { nodeWarning: node.warning(input.platform) }),
    },
    rules: rulesState(input.home),
  }
}

function serverState(home: string, locale: string): Pick<AntigravityPlan['server'], 'state' | 'detail' | 'registeredLocale'> {
  const reading = antigravityServerSetup(home)
  // No mcp_config.json is a fresh agy with nothing registered, not a file we
  // could not make sense of.
  if (reading.absent) return { state: 'missing', detail: 'the polyglots MCP server is not registered' }
  if (reading.state !== 'ok') return { state: reading.state, ...(reading.detail === undefined ? {} : { detail: reading.detail }) }
  // A registration without the variable is left alone: the server then takes
  // defaultLocale, which may well be this locale, and there is nothing to
  // compare.
  if (reading.locale !== undefined && normalizeLocale(reading.locale) !== locale) {
    return {
      state: 'stale-locale',
      detail: `the polyglots MCP server is registered for ${reading.locale}, not ${locale}`,
      registeredLocale: reading.locale,
    }
  }
  return { state: 'ok' }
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
  } else if (server.state === 'stale-locale') {
    const locale = server.argv.find((a) => a.startsWith('POLYGLOTS_LOCALE='))?.slice('POLYGLOTS_LOCALE='.length) ?? ''
    steps.push({
      title: `Register the polyglots tools again, for ${locale} (they are registered for ${server.registeredLocale}):`,
      command: commandLine(server.argv),
    })
  }
  if ((server.state === 'missing' || server.state === 'stale-locale') && server.nodeWarning !== undefined) {
    steps.push({ title: server.nodeWarning })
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
