import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { excerpt } from '../logs/excerpt.js'
import { serverLaunch } from '../mcp/config.js'
import { killTree, spawnPlan } from '../spawn-plan.js'
import type { ReviewProvider } from '../types.js'
import {
  antigravityFixSteps,
  antigravityPlan,
  applyAntigravitySetup,
  localApplyDeps,
  type AntigravityApplyResult,
  type AntigravityPlan,
} from './antigravity-setup.js'
import { trackAgent } from './children.js'
import { discoverAgents, type AgentStatus } from './discover.js'
import { installHint } from './install-hints.js'
import { childEnv } from './run.js'

// Everything between "I have a Google account" and an agent that can review,
// done by the app: the vendor's installer, the sign-in in the browser, and
// for antigravity the connection to polyglots.
//
// The app used to print the commands and the JSON for the person to run. The
// people who need them most have never used a terminal beyond typing
// polyglots, and a wizard that shows them an MCP command reads as a warning
// to stop. doctor still prints every one of them for whoever wants to do it
// by hand.
//
// What is left is asked of the machine before each part and after it, never
// inferred from an exit code: an installer piped into a shell exits 0 when
// the download failed, and a person can have done a part themselves since.

export type ConnectStage = 'install' | 'sign-in' | 'connect'

export interface ConnectUpdate {
  stage: ConnectStage
  // The page the sign-in opened, for a browser that did not come up.
  url?: string
}

export type ConnectResult =
  | { state: 'ready' }
  | { state: 'cancelled' }
  | {
      state: 'failed'
      stage: ConnectStage
      // One line from whatever failed, for the person who helps.
      detail?: string
      // The installer finished and the agent is still nowhere we look.
      notFound?: true
    }

export interface SetupCommand {
  // The whole line when shell is set, the program otherwise.
  file: string
  args: string[]
  shell: boolean
  env: NodeJS.ProcessEnv
}

export interface CommandResult {
  code: number | null
  output: string
  timedOut: boolean
}

export interface RunOptions {
  signal: AbortSignal
  onOutput: (text: string) => void
  timeoutMs: number
}

export interface ConnectDeps {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  discover: (opts: { refresh: true; account?: true }) => Promise<AgentStatus[]>
  run: (command: SetupCommand, opts: RunOptions) => Promise<CommandResult>
  plan: () => AntigravityPlan
  apply: (plan: AntigravityPlan) => Promise<AntigravityApplyResult>
}

export interface ConnectOptions {
  signal: AbortSignal
  onUpdate: (update: ConnectUpdate) => void
}

// Both are a person's or a slow line's time, not a program's: a download on a
// bad connection, and finding a password. esc ends either sooner.
const INSTALL_TIMEOUT_MS = 15 * 60_000
const SIGN_IN_TIMEOUT_MS = 15 * 60_000

export async function connectAgent(provider: ReviewProvider, opts: ConnectOptions, deps: ConnectDeps = localDeps()): Promise<ConnectResult> {
  const { signal, onUpdate } = opts
  const hint = installHint(provider, deps.platform)
  // agy is asked itself, a few seconds, because the quick look reads its token
  // file, and that outlives a sign-out.
  const look = async (): Promise<AgentStatus | undefined> =>
    (await deps.discover({ refresh: true, ...(provider === 'antigravity' ? { account: true as const } : {}) })).find((a) => a.provider === provider)

  onUpdate({ stage: 'install' })
  let agent = await look()
  if (signal.aborted) return { state: 'cancelled' }
  let installed = false
  if (agent?.path === undefined) {
    // A path the person set by hand: no installer puts a file there.
    if (agent !== undefined && agent.binSource !== 'default') return failed('install', agent.reason)
    const result = await deps.run(
      { file: hint.install.command, args: [], shell: true, env: { ...deps.env, ...hint.installEnv } },
      { signal, onOutput: () => undefined, timeoutMs: INSTALL_TIMEOUT_MS },
    )
    if (signal.aborted) return { state: 'cancelled' }
    agent = await look()
    if (signal.aborted) return { state: 'cancelled' }
    if (agent?.path === undefined) {
      return result.code === 0 ? { state: 'failed', stage: 'install', notFound: true } : failed('install', lastLine(result))
    }
    installed = true
  }
  // Found, and it cannot even print its version.
  if (agent.version === undefined && !agent.usable) return failed('install', agent.reason)

  // An unknown sign-in is let through, as everywhere else, except straight
  // after an install: nobody has signed in to that one yet.
  if (agent.auth.state === 'signed-out' || (installed && agent.auth.state === 'unknown')) {
    onUpdate({ stage: 'sign-in' })
    let said = ''
    let sent = false
    const result = await deps.run(
      { file: agent.path!, args: hint.signIn.command.split(' ').slice(1), shell: false, env: deps.env },
      {
        signal,
        timeoutMs: SIGN_IN_TIMEOUT_MS,
        onOutput: (text) => {
          said += text
          const url = sent ? undefined : signInUrl(said)
          if (url === undefined) return
          sent = true
          onUpdate({ stage: 'sign-in', url })
        },
      },
    )
    if (signal.aborted) return { state: 'cancelled' }
    agent = await look()
    if (signal.aborted) return { state: 'cancelled' }
    if (agent === undefined || agent.auth.state === 'signed-out' || (result.code !== 0 && agent.auth.state !== 'signed-in')) {
      return failed('sign-in', lastLine(result))
    }
  }

  if (provider === 'antigravity') {
    const plan = deps.plan()
    if (antigravityFixSteps(plan).length > 0) {
      onUpdate({ stage: 'connect' })
      const result = await deps.apply(plan)
      agent = await look()
      if (agent?.usable !== true) return failed('connect', result.server.detail ?? result.rules.detail ?? agent?.reason)
    }
  }
  return agent.usable ? { state: 'ready' } : failed(provider === 'antigravity' ? 'connect' : 'install', agent.reason)
}

function failed(stage: ConnectStage, detail: string | undefined): ConnectResult {
  return { state: 'failed', stage, ...(detail === undefined || detail === '' ? {} : { detail }) }
}

function lastLine(result: CommandResult): string | undefined {
  if (result.timedOut) return 'it took too long'
  const line = result.output
    .split(/\r?\n/)
    // The rest are colour and cursor codes, which would act on the app's screen.
    .map((l) => l.replace(/\x1b\[[0-9;?]*[A-Za-z]|[\x00-\x1f\x7f]/g, '').trim())
    .filter((l) => l !== '')
    .at(-1)
  return line === undefined ? undefined : excerpt(line, 200)
}

/** The sign-in page in what a CLI has printed so far, once the whole link has arrived. */
export function signInUrl(output: string): string | undefined {
  return /https:\/\/[^\s\x00-\x1f"'<>]+(?=\s)/.exec(output)?.[0]
}

/**
 * Runs an installer or a sign-in out of sight, collecting what it prints.
 *
 * In a session of its own on POSIX, for two reasons. The app is drawing on
 * the terminal, and a script can open /dev/tty and ask a question there with
 * its stdin closed, as codex's installer does; without a controlling terminal
 * there is none to open. And a cancel has to end everything the line started:
 * killing only the shell leaves curl and the installer running.
 */
export function runSetupCommand(command: SetupCommand, { signal, onOutput, timeoutMs }: RunOptions): Promise<CommandResult> {
  return new Promise((resolve) => {
    const windows = process.platform === 'win32'
    const plan = command.shell ? { file: command.file, args: [], shell: true } : spawnPlan(command.file, command.args, process.platform)
    let output = ''
    let timedOut = false
    let settled = false
    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', kill)
      resolve({ code, output, timedOut })
    }
    // The home folder: polyglots may be open in a project, and nothing an
    // installer leaves behind belongs there.
    const child = spawn(plan.file, plan.args, {
      cwd: homedir(),
      env: command.env,
      shell: plan.shell,
      detached: !windows,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    trackAgent(child, { group: !windows })
    const kill = () => {
      if (windows) killTree(child.pid)
      else if (child.pid !== undefined) {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          // Already gone.
        }
      }
      finish(null)
    }
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, timeoutMs)
    const collect = (text: string) => {
      // Enough for the last line of it; a progress bar can print for minutes.
      output = (output + text).slice(-20_000)
      onOutput(text)
    }
    child.stdout.setEncoding('utf8').on('data', collect)
    child.stderr.setEncoding('utf8').on('data', collect)
    child.on('error', (err) => {
      output += err.message
      finish(null)
    })
    child.on('close', (code) => finish(code))
    signal.addEventListener('abort', kill, { once: true })
    if (signal.aborted) kill()
  })
}

function localDeps(): ConnectDeps {
  return {
    platform: process.platform,
    env: childEnv(process.env),
    discover: discoverAgents,
    run: runSetupCommand,
    plan: () => antigravityPlan({ home: homedir(), launch: serverLaunch(), platform: process.platform }),
    apply: (plan) => applyAntigravitySetup(plan, localApplyDeps(homedir())),
  }
}
