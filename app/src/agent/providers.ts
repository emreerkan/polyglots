import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { docsUrl } from '../docs-links.js'
import type { Locale, PolyglotsConfig, ReviewChoice, ReviewProvider } from '../types.js'
import { excerpt } from '../logs/excerpt.js'
import { agyModelLabel, isModelId } from './model-names.js'
import {
  CODEX_DISABLED_FEATURES,
  CODEX_NO_PROJECT_DOC,
  codexAnswerComplete,
  codexAnswerText,
  codexMcpArgs,
  codexProbeArgs,
  codexSettings,
  codexUsage,
  readCodexStream,
  readLoginStatus,
  strictSchema,
} from './codex.js'

// The only tools a review is allowed to reach for. Every provider restricts to
// these, by different means: Claude takes a flag, antigravity takes allow-rules
// in its own settings file, which is why it needs a documented setup step, and
// codex is given only the polyglots server and has its other tools disabled.
export const MCP_TOOLS = [
  'mcp__polyglots__glossary_lookup',
  'mcp__polyglots__consistency_lookup',
  'mcp__polyglots__tm_lookup',
] as const

// Enough for the agent to notice its own deadline and report it before the
// caller's timer gives up on it.
const GRACE_SECONDS = 30

export const PROVIDERS: readonly ReviewProvider[] = ['claude', 'antigravity', 'codex']

// Claude stays the default. It is the faster of the two and the more
// conservative, and it is what every cached verdict was formed under.
export const DEFAULT_PROVIDER: ReviewProvider = 'claude'

export function isReviewProvider(value: string): value is ReviewProvider {
  return (PROVIDERS as readonly string[]).includes(value)
}

/**
 * A failure from the agent CLI, carrying whatever account of itself it gave.
 *
 * Deliberately without a notion of which failures are worth retrying. 0.12.0
 * added one, marking a refused batch settled so the retry would not replay it,
 * and it was wrong: see the retry loop in audit.ts for what that cost and why
 * every failure here is worth a second attempt.
 */
export class AgentError extends Error {
  override readonly name: string = 'AgentError'
  readonly stderr: string

  constructor(message: string, details: { stderr?: string } = {}) {
    super(message)
    this.stderr = details.stderr ?? ''
  }
}

export interface AgentRunOptions {
  mcpConfigPath: string
  // Which CLI to drive. Absent means the default, so every existing caller that
  // passed nothing keeps driving Claude.
  provider?: ReviewProvider
  // Overrides the provider's binary, for tests and for an install that is not
  // on PATH.
  bin?: string
  model?: string
  // codex only. The others take effort inside the model name (antigravity) or
  // not at all from us (claude), so a value here is ignored by their argv.
  // A string because a config.toml effort reaches it unchecked (agentModel).
  effort?: string
  // The run's locale, put in the agent's environment for the lookup server it
  // starts (spawnAgent). Only antigravity needs it: the others are handed
  // mcp.json, which names the locale itself.
  locale?: Locale
  cwd?: string
  // Told how often the agent has used the lookup tools so far, while it works:
  // see askAgent. Nothing is counted without it.
  onLookups?: (count: number) => void
  // How often that is looked at. For tests.
  lookupsEveryMs?: number
  // Only the glossary may be looked up. The other two lookups return approved
  // strings, which a review of approved strings must not lean on.
  glossaryOnly?: boolean
  // Set by askAgent alone: where the lookup server is to count.
  lookupsFile?: string
  timeoutMs?: number
  killGraceMs?: number
}

/** Where the binary a provider runs came from. */
export type BinSource = 'default' | 'POLYGLOTS_AGENT_BIN' | 'POLYGLOTS_CLAUDE_BIN'

/**
 * Whether the CLI is signed in, as far as can be told without asking it to do
 * any work. `unknown` is a real answer, not a failure: it is what another
 * tool's state looks like when it cannot be read, and it never hides a
 * provider.
 */
export interface AuthStatus {
  state: 'signed-in' | 'signed-out' | 'unknown'
  detail?: string
}

/** Whether the one-off setup a provider needs is in place. */
export interface SetupStatus {
  state: 'ok' | 'missing' | 'unknown'
  detail?: string
  // Which parts are missing, so a caller that has to say what to do next does
  // not parse it back out of detail. antigravity only, and only when missing.
  missing?: AgentSetupPart[]
}

export type AgentSetupPart = 'server' | 'rules'

export interface ProbeResult {
  // null when the process never started or was killed.
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

/**
 * Runs one probe to completion. Never rejects: a spawn error is `code: null`,
 * so every check can be written as a reading of a result rather than a
 * try/catch around a process.
 *
 * The env is passed in rather than read, because the caller has already
 * stripped the Claude Code session markers from it, and a fake needs to be
 * able to see that it did.
 */
export type ProbeExec = (
  cmd: string,
  args: string[],
  opts: { timeoutMs: number; env: NodeJS.ProcessEnv; input?: string },
) => Promise<ProbeResult>

export interface ProbeContext {
  // The resolved path of the binary, so a probe runs what discovery found.
  bin: string
  home: string
  env: NodeJS.ProcessEnv
  exec: ProbeExec
  timeoutMs: number
}

export interface ProviderSpec {
  name: ReviewProvider
  bin: string
  /** Arguments that make the CLI print its version and exit, doing nothing else. */
  versionArgs: string[]
  /** A local, free sign-in check. Must never send a prompt. */
  checkAuth(ctx: ProbeContext): Promise<AuthStatus>
  /** The one-off setup the provider needs, for a provider that needs any. */
  checkSetup?(home: string): SetupStatus
  /**
   * The one check that spends a request, behind `doctor --live` only. The
   * prompt goes on stdin; `read` throws AgentError when the answer is not a
   * success. It does not reuse readEnvelope, because no schema is involved
   * and the answer is plain text.
   */
  liveProbe: { args(timeoutMs: number): string[]; read(stdout: string): void }
  /**
   * How the JSON schema reaches the CLI.
   *
   * Claude takes it as argv text. antigravity accepts either, and a path is
   * chosen for it because argv is a shared budget with the prompt, and the
   * audit schema is the larger of the two constants.
   */
  schemaAs: 'inline' | 'file'
  /**
   * How long one batch may take, when the caller names no limit.
   *
   * A property of the agent, not of the work. Claude issues its tool calls
   * concurrently; antigravity issues one per planner turn, so the same batch
   * costs it twenty-odd sequential round trips and a shared 300s ceiling cut
   * its slower batches off mid-question.
   */
  defaultTimeoutMs: number
  buildArgs(schema: string, opts: AgentRunOptions): string[]
  /** The provider's own envelope, reduced to the object the schema asked for. */
  readEnvelope(stdout: string): unknown
  /**
   * Whether stdout already holds the agent's whole answer, so the run can be
   * read and the process killed without waiting for it to exit. Only for an
   * agent known to hang after answering; absent means wait for the exit.
   */
  answerComplete?(stdout: string): boolean
  /**
   * How long an answered agent is left to exit by itself before it is killed.
   * Absent means at once, which antigravity needs: the build that hangs never
   * exits, so waiting would only delay the kill. The answer is returned when
   * it is complete either way; this decides only when the process is ended.
   */
  answerExitGraceMs?: number
  /**
   * The schema as this CLI will accept it, applied before it is written or
   * passed. Absent means the schema as given. codex wants OpenAI's strict form
   * (see strictSchema), which the other two would accept but do not need, and
   * the zod side keeps validating the original either way.
   */
  prepareSchema?(schema: unknown): unknown
  /** Token counts from the output, for the run log's agent-exit line. */
  usage?(stdout: string): Record<string, number> | undefined
}

function envelopeOf(stdout: string, provider: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new AgentError(`${provider} stdout is not JSON: ${excerpt(stdout, 200)}`)
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new AgentError(`${provider} stdout JSON is not an object`)
  }
  return parsed as Record<string, unknown>
}

// claude and antigravity both put the schema-validated object here, under the
// same name; codex has no envelope and is read by readCodexStream instead. It
// is preferred over the assistant's text because it is the only field either
// one guarantees has been checked against the schema.
function structuredOutput(env: Record<string, unknown>): unknown | undefined {
  const value = env.structured_output
  return typeof value === 'object' && value !== null ? value : undefined
}

const claude: ProviderSpec = {
  name: 'claude',
  bin: 'claude',
  schemaAs: 'inline',
  // Five minutes, for a batch of up to 150 strings. It was raised to fifteen
  // for a while, on a guess of four seconds a string, at which a batch of 100
  // would have run into this limit. Measured since: 100 strings take claude 42
  // to 53 seconds, so about half a second each, and the largest batch the app
  // offers has four times its pace here. That margin is for a file of long
  // strings and a slow hour. More than it only makes a call that hangs cost
  // more: it is waited for this long, twice for a batch, and a stop from the
  // web interface waits for both.
  defaultTimeoutMs: 300_000,
  versionArgs: ['--version'],
  /**
   * `claude auth status --json` reads local state and costs nothing. Its exit
   * code is not trusted, because a signed-out CLI may exit non-zero while still
   * printing the answer, so stdout is read whatever the code. Anything that
   * does not parse, such as an older build printing usage for a subcommand it
   * lacks, is unknown rather than signed out: it says nothing about sign-in.
   */
  async checkAuth(ctx) {
    const result = await ctx.exec(ctx.bin, ['auth', 'status', '--json'], { timeoutMs: ctx.timeoutMs, env: ctx.env })
    if (result.timedOut) return { state: 'unknown', detail: 'auth status timed out' }
    let parsed: unknown
    try {
      parsed = JSON.parse(result.stdout)
    } catch {
      return { state: 'unknown', detail: 'auth status gave no readable answer' }
    }
    const loggedIn = (parsed as { loggedIn?: unknown } | null)?.loggedIn
    if (loggedIn === false) return { state: 'signed-out', detail: 'not logged in (run: claude auth login)' }
    if (loggedIn !== true) return { state: 'unknown', detail: 'auth status gave no readable answer' }
    const method = (parsed as { authMethod?: unknown }).authMethod
    return typeof method === 'string' && method.length > 0 ? { state: 'signed-in', detail: method } : { state: 'signed-in' }
  },
  // No tools at all: strict MCP with no config means no servers, so the probe
  // is one model turn and nothing else.
  liveProbe: {
    args: () => [
      '-p',
      '--output-format',
      'json',
      '--no-session-persistence',
      '--strict-mcp-config',
      '--restricted',
      '--permission-prompts',
      'none',
    ],
    read(stdout) {
      const env = envelopeOf(stdout, 'claude')
      if (env.is_error === true) {
        throw new AgentError(`claude reported an error: ${String(env.result ?? env.subtype ?? 'unknown')}`)
      }
    },
  },
  // The prompt is sent on stdin, never as argv: --allowedTools and --mcp-config
  // are variadic on the real CLI and would swallow a trailing positional, and
  // a batch with long .po comments can exceed ARG_MAX. Each variadic flag is
  // still followed by a non-variadic flag so it cannot absorb a later value.
  buildArgs(schema, opts) {
    const args = [
      '-p',
      '--output-format',
      'json',
      '--json-schema',
      schema,
      '--mcp-config',
      opts.mcpConfigPath,
      '--strict-mcp-config',
      '--restricted',
      '--allowedTools',
      MCP_TOOLS.join(','),
      '--permission-prompts',
      'none',
      '--no-session-persistence',
    ]
    if (opts.model) args.push('--model', opts.model)
    return args
  },
  // { type: 'result', subtype, is_error, result: string, structured_output?: object }
  readEnvelope(stdout) {
    const env = envelopeOf(stdout, 'claude')
    if (env.is_error === true) {
      throw new AgentError(`claude reported an error: ${String(env.result ?? env.subtype ?? 'unknown')}`)
    }
    const output = structuredOutput(env)
    if (output !== undefined) return output
    // Older builds put the raw JSON string in `result` instead.
    if (typeof env.result === 'string') {
      try {
        return JSON.parse(env.result)
      } catch {
        throw new AgentError(`claude result field is not JSON: ${excerpt(env.result, 200)}`)
      }
    }
    throw new AgentError('claude envelope has neither structured_output nor a string result')
  },
}

const antigravity: ProviderSpec = {
  name: 'antigravity',
  bin: 'agy',
  schemaAs: 'file',
  // Measured: batches that finished took two to three and a half minutes, and
  // every one that needed more than about 28 tool calls hit the old 300s
  // ceiling. Twenty minutes is room for the tail rather than an expectation.
  defaultTimeoutMs: 1_200_000,
  versionArgs: ['--version'],
  /**
   * There is no status subcommand, so the token file stands in for one. Its
   * absence is unknown, not signed out: the storage is antigravity's, not
   * ours, and could move in any release. A missing file must not hide a
   * provider that works.
   */
  async checkAuth(ctx) {
    return existsSync(join(antigravityDir(ctx.home), 'antigravity-oauth-token'))
      ? { state: 'signed-in' }
      : { state: 'unknown', detail: 'no token file where antigravity used to keep it' }
  },
  /**
   * Checked because both failures are silent. Without the allow-rules every
   * tool call is denied; without a registered server that starts, there are no
   * tools to call. Either way the CLI exits zero and the run is worse than
   * useless (notes/antigravity.md). A missing rule or server is missing; a
   * file that cannot be read or has an unexpected shape is unknown, and fails
   * open the way configuredModel does.
   *
   * A file that does not exist is missing too, once agy's own folder is
   * there. Read as unknown, a freshly signed-in agy, which has written
   * neither file, was usable: setup said ready, the app's wizard took it on
   * one enter, and every review ran with no tools, while the setup plan
   * listed the very steps that would have fixed it. The folder is what keeps
   * the fail-open reason alive: without it, the files may have moved in an
   * agy release we have not seen, and then absence says nothing.
   *
   * Only read here. Making the changes is applyAntigravitySetup's, in
   * src/agent/antigravity-setup.ts, and only after the person agreed to them:
   * the files are shared with their own agy sessions, so discovery, which
   * runs at every launch, must never be what changes them.
   */
  checkSetup(home) {
    const known = existsSync(antigravityDir(home))
    const absentIsMissing = (status: SetupStatus & { absent?: true }, detail: string): SetupStatus =>
      status.absent === true && known ? { state: 'missing', detail } : status
    const parts = [
      { part: 'server' as const, status: absentIsMissing(antigravityServerSetup(home), 'the polyglots MCP server is not registered') },
      { part: 'rules' as const, status: absentIsMissing(antigravityRuleSetup(home), `missing permission rules: ${ANTIGRAVITY_RULES.join(', ')}`) },
    ]
    const missing = parts.filter(({ status }) => status.state === 'missing')
    if (missing.length > 0) {
      return {
        state: 'missing',
        detail: `${missing.map(({ status }) => status.detail).join('; ')} (see ${docsUrl('antigravity')})`,
        missing: missing.map(({ part }) => part),
      }
    }
    const unknown = parts.find(({ status }) => status.state === 'unknown')?.status
    return unknown === undefined ? { state: 'ok' } : { state: 'unknown', ...(unknown.detail === undefined ? {} : { detail: unknown.detail }) }
  },
  liveProbe: {
    args: (timeoutMs) => ['--output-format', 'json', '--print-timeout', printTimeout(timeoutMs)],
    read(stdout) {
      const env = envelopeOf(stdout, 'antigravity')
      const status = typeof env.status === 'string' ? env.status : 'unknown'
      if (status !== 'SUCCESS') {
        throw new AgentError(`antigravity reported ${status}: ${String(env.error ?? 'no error given')}`)
      }
    },
  },
  /**
   * No `-p`. Its `-p` requires its value inline, which would put a whole batch
   * of source strings and comments into argv; omitting it makes the CLI read
   * the prompt from stdin, which has no such ceiling.
   *
   * No MCP flags either. antigravity has no per-invocation equivalent of
   * --mcp-config, so the server is registered with it once and the tools are
   * permitted by allow-rules in its settings. The one thing a run has to tell
   * the server, its locale, goes through the environment (spawnAgent). That is the setup documented in
   * notes/antigravity.md, and without it every tool call is silently denied and
   * the run returns no structured output.
   */
  buildArgs(schema, opts) {
    const args = ['--output-format', 'json', '--json-schema', schema]
    // Its own limit is set just inside ours so that it, not the kill, decides a
    // timeout and gets to say why. Given the same deadline both fire at once,
    // the process is signalled before it can write anything, and every timeout
    // was reported with an empty stderr. Its own default is 0, meaning wait
    // forever, so leaving the flag off would put the whole burden on the kill.
    args.push('--print-timeout', printTimeout(opts.timeoutMs ?? antigravity.defaultTimeoutMs))
    // A review needs no shell, and the prompt saying so did not stop Gemini
    // Flash writing and running Python scripts in the folder it was started
    // in. In the sandbox a command fails with "Operation not permitted", and
    // the model has to ask to run it outside. Tried on 1.4.8: with
    // toolPermission always-proceed that request is granted unasked, so this
    // stops nothing there, and file writes go through either way, which is
    // what the per-call folder in run.ts is for. Under the default
    // request-review a bypass needs an approval that print mode has nobody to
    // give; that is how it reads, not something tried. --mode plan was tried
    // too and blocked nothing.
    args.push('--sandbox')
    if (opts.model) args.push('--model', opts.model)
    return args
  },
  /**
   * antigravity 1.3.6 and 1.4.0 can write their whole envelope and then never
   * exit: run on a captured 25-entry review prompt four times, it answered
   * every time and hung three times, past any limit, ignoring SIGTERM. Waiting
   * for the exit lost each such batch to the twenty-minute limit, then lost
   * the retry the same way, and left its entries unreviewed.
   *
   * The envelope is one JSON object on one line, newline-terminated, and
   * always carries a status, so a line that parses as an object with a status
   * is the end of the answer. Any status counts: an error envelope is as final
   * as a success, and readEnvelope reports it the same way either way.
   */
  answerComplete(stdout) {
    if (!stdout.endsWith('\n')) return false
    try {
      const env: unknown = JSON.parse(stdout)
      return typeof env === 'object' && env !== null && typeof (env as { status?: unknown }).status === 'string'
    } catch {
      return false
    }
  },
  // { conversation_id, status, response: string, error?, structured_output?, usage }
  readEnvelope(stdout) {
    const env = envelopeOf(stdout, 'antigravity')
    const status = typeof env.status === 'string' ? env.status : 'unknown'
    if (status !== 'SUCCESS') {
      throw new AgentError(`antigravity reported ${status}: ${String(env.error ?? 'no error given')}`)
    }
    const output = structuredOutput(env)
    if (output !== undefined) return output
    if (typeof env.response === 'string' && env.response.trim().length > 0) {
      try {
        return JSON.parse(env.response)
      } catch {
        throw new AgentError(`antigravity response field is not JSON: ${excerpt(env.response, 200)}`)
      }
    }
    // A soft-denied tool exits zero with a null structured_output and an empty
    // response string, and says why only on stderr, which the caller appends.
    // Reporting the empty string as malformed JSON printed a colon with
    // nothing after it and named the one thing that was not wrong: there is no
    // JSON here because there is no answer here.
    throw new AgentError('antigravity produced no output; a tool it needed was most likely denied')
  },
}

const codex: ProviderSpec = {
  name: 'codex',
  bin: 'codex',
  schemaAs: 'file',
  // The spike's 50-entry batches took 6 to 17 seconds. A batch of 100 with
  // real lookups was not measured, and ten minutes is room for the tail.
  defaultTimeoutMs: 600_000,
  versionArgs: ['--version'],
  // Local and free: it reads the stored credential and sends nothing.
  async checkAuth(ctx) {
    return readLoginStatus(await ctx.exec(ctx.bin, ['login', 'status'], { timeoutMs: ctx.timeoutMs, env: ctx.env }))
  },
  // No MCP and the shell disabled: one model turn, nothing else. Without a
  // model or effort, and --ignore-user-config keeps codex from reading its own
  // config.toml, so this asks codex's built-in default, not what a run would
  // resolve; the run's own model is checked by the provider check instead.
  liveProbe: {
    args: () => codexProbeArgs({}),
    read(stdout) {
      codexAnswerText(stdout)
    },
  },
  // Safe across the codex.ts import cycle: a function declaration is hoisted.
  prepareSchema: strictSchema,
  /**
   * --ignore-user-config is not optional. The person's ~/.codex/config.toml
   * loads plugins and other MCP servers, any of which is a tool a .po string
   * could steer the model to, and may name a model their plan cannot use; the
   * flag drops all of it and keeps the sign-in. The model and effort it would
   * have given are read by agentModel instead and passed back as -m and -c.
   *
   * The MCP server comes from the mcp.json written for Claude, so one file
   * decides the launch line and the locale and POLYGLOTS_HOME reach codex's
   * server exactly as they reach Claude's. codexMcpArgs ends with the
   * approval flag: exec has no one to ask, and without it every tool call is
   * cancelled and the run exits zero with verdicts formed on no lookups.
   *
   * --sandbox read-only is belt and braces, since the shell is disabled
   * anyway. The prompt goes on stdin through the trailing dash.
   */
  buildArgs(schema, opts) {
    return [
      'exec',
      '--ignore-user-config',
      '--ephemeral',
      '--skip-git-repo-check',
      '--json',
      '--sandbox',
      'read-only',
      '--output-schema',
      schema,
      ...(opts.model ? ['-m', opts.model] : []),
      ...(opts.effort === undefined ? [] : ['-c', `model_reasoning_effort="${opts.effort}"`]),
      ...CODEX_NO_PROJECT_DOC,
      ...codexMcpArgs(readMcpConfig(opts.mcpConfigPath)),
      ...CODEX_DISABLED_FEATURES.flatMap((feature) => ['--disable', feature]),
      '-c',
      'web_search="disabled"',
      '-',
    ]
  },
  readEnvelope: (stdout) => readCodexStream(stdout),
  // No hang was seen in the spike. This is the antigravity contract kept as
  // cheap insurance: a codex that answers and stays costs nothing.
  answerComplete: (stdout) => codexAnswerComplete(stdout),
  // codex does exit by itself, a moment after turn.completed. Killed at once,
  // every answered call was logged as killed by SIGKILL, which read as a hang
  // in every run log, and codex lost its own shutdown. Two seconds is far past
  // the exit seen in practice and still ends one that stays.
  answerExitGraceMs: 2_000,
  usage: (stdout) => codexUsage(stdout),
}

const SPECS: Record<ReviewProvider, ProviderSpec> = { claude, antigravity, codex }

// An AgentError rather than the bare ENOENT, so a batch that cannot start
// codex is reported and retried like any other agent failure, and says which
// file it looked for.
function readMcpConfig(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch (err) {
    throw new AgentError(`could not read the MCP config for codex at ${path}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

export function antigravityDir(home: string): string {
  return join(home, '.gemini', 'antigravity-cli')
}

export function antigravitySettingsFile(home: string): string {
  return join(antigravityDir(home), 'settings.json')
}

export function antigravityMcpConfigFile(home: string): string {
  return join(home, '.gemini', 'config', 'mcp_config.json')
}

/**
 * A reading of one of antigravity's files. `absent` marks a file that does not
 * exist, which the setup plan reads as nothing done yet, since that is what a
 * fresh agy looks like and the plan's job is to say what to do next.
 * Discovery reads it the same way only when agy's folder is there (see
 * checkSetup), and otherwise as unknown, failing open.
 */
export interface AntigravityRuleReading extends SetupStatus {
  absent?: true
  // Set when the file was read: the rules no allow-rule covers yet.
  missingRules?: string[]
}

export interface AntigravityServerReading extends SetupStatus {
  absent?: true
  // The POLYGLOTS_LOCALE the registration passes, when it passes one.
  locale?: string
}

const notFound = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'ENOENT'

export function antigravityRuleSetup(home: string): AntigravityRuleReading {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(antigravitySettingsFile(home), 'utf8'))
  } catch (err) {
    return { state: 'unknown', detail: 'could not read antigravity settings.json', ...(notFound(err) ? { absent: true as const } : {}) }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { state: 'unknown', detail: 'antigravity settings.json is not an object' }
  }
  // No permissions block at all is a readable file that allows nothing,
  // which is the ordinary state before the documented setup step.
  const permissions = (parsed as { permissions?: unknown }).permissions ?? {}
  if (typeof permissions !== 'object' || permissions === null || Array.isArray(permissions)) {
    return { state: 'unknown', detail: 'permissions in antigravity settings.json is not an object' }
  }
  const allow = (permissions as { allow?: unknown }).allow ?? []
  if (!Array.isArray(allow)) return { state: 'unknown', detail: 'permissions.allow is not a list' }
  const rules = allow.filter((given): given is string => typeof given === 'string')
  const missing = ANTIGRAVITY_RULES.filter((rule) => !rules.some((given) => antigravityRuleCovers(given, rule)))
  if (missing.length === 0) return { state: 'ok', missingRules: [] }
  return { state: 'missing', detail: `missing permission rules: ${missing.join(', ')}`, missingRules: missing }
}

/**
 * Whether antigravity's own settings run every shell command without asking:
 * toolPermission always-proceed, with no deny rule for commands. A review
 * batch is text from plugin authors, so a string in one can then have the
 * agent run a command on the reviewer's machine; --sandbox does not stop it,
 * because the bypass it asks for is approved the same way. Deny rules apply
 * in every mode, which is why one for command(*) is the answer, but they live
 * in the same global file and also bind the person's own agy sessions. So it
 * is the person's call, said by doctor and in the docs and never before a
 * run. An unreadable file says nothing: the setup check reports that.
 */
export function antigravityApprovesCommands(home: string): boolean {
  try {
    const parsed = JSON.parse(readFileSync(join(antigravityDir(home), 'settings.json'), 'utf8')) as {
      toolPermission?: unknown
      permissions?: { deny?: unknown }
    }
    if (parsed?.toolPermission !== 'always-proceed') return false
    const deny = parsed.permissions?.deny
    return !(Array.isArray(deny) && deny.includes('command(*)'))
  } catch {
    return false
  }
}

/**
 * The server `agy mcp add polyglots` registered, in ~/.gemini/config, which
 * is shared with the other Gemini tools rather than kept in the CLI's folder.
 *
 * A checkout that moved left the registration pointing at a server.js that no
 * longer existed. agy started without the tools and logged nothing, so every
 * batch ran with no glossary or memory lookup, and a model with nothing to
 * call sometimes reached for a shell command instead, was denied, and ended
 * the batch with no answer. Only absolute paths are checked: a relative one
 * resolves against whatever folder agy is started in, which is not ours to
 * know.
 */
export function antigravityServerSetup(home: string): AntigravityServerReading {
  let parsed: unknown
  try {
    const text = readFileSync(antigravityMcpConfigFile(home), 'utf8')
    // agy's first start writes this file empty, before anything is
    // registered. That is the state of every fresh machine, so it reads as
    // nothing registered rather than as a file that could not be understood:
    // unknown fails open, which hid the register step and called antigravity
    // usable while every tool call would be denied.
    parsed = text.trim() === '' ? {} : JSON.parse(text)
  } catch (err) {
    return { state: 'unknown', detail: 'could not read antigravity mcp_config.json', ...(notFound(err) ? { absent: true as const } : {}) }
  }
  const raw = (parsed as { mcpServers?: unknown } | null)?.mcpServers
  // An object without the key has no servers yet, the same as an empty one.
  const servers = raw === undefined && typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? {} : raw
  if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) {
    return { state: 'unknown', detail: 'mcpServers in antigravity mcp_config.json is not an object' }
  }
  const server = (servers as Record<string, unknown>).polyglots
  if (server === undefined) return { state: 'missing', detail: 'the polyglots MCP server is not registered' }
  if (typeof server !== 'object' || server === null) {
    return { state: 'unknown', detail: 'the polyglots entry in mcp_config.json is not an object' }
  }
  const { command, args, disabled, env } = server as { command?: unknown; args?: unknown; disabled?: unknown; env?: unknown }
  if (disabled === true) return { state: 'missing', detail: 'the polyglots MCP server is disabled' }
  const paths = [command, ...(Array.isArray(args) ? args : [])].filter(
    (part): part is string => typeof part === 'string' && isAbsolute(part),
  )
  const gone = paths.find((path) => !existsSync(path))
  if (gone !== undefined) return { state: 'missing', detail: `the polyglots MCP server points at ${gone}, which does not exist` }
  const locale = typeof env === 'object' && env !== null ? (env as Record<string, unknown>).POLYGLOTS_LOCALE : undefined
  return typeof locale === 'string' && locale.trim() !== '' ? { state: 'ok', locale: locale.trim() } : { state: 'ok' }
}

function printTimeout(budgetMs: number): string {
  return `${Math.max(30, Math.floor(budgetMs / 1000) - GRACE_SECONDS)}s`
}

// Derived from MCP_TOOLS rather than written out, so a fourth tool cannot be
// added to the review without discovery asking for its rule too. The target
// is server/tool: mcp__polyglots__tm_lookup becomes mcp(polyglots/tm_lookup).
export const ANTIGRAVITY_RULES: readonly string[] = MCP_TOOLS.map(
  (tool) => `mcp(${tool.replace(/^mcp__/, '').replace('__', '/')})`,
)

const MCP_RULE = /^mcp\((.*)\)$/

/**
 * Whether an allow-rule from antigravity's settings permits `wanted`, one of
 * ANTIGRAVITY_RULES.
 *
 * Comparing strings rejected rules antigravity honours. It matches each token
 * of a rule's target as an anchored regular expression (notes/antigravity.md),
 * so mcp(polyglots/(glossary|consistency|tm)_lookup) permits all three tools
 * and the setup check called it missing. Matching the same way is the only
 * reading that agrees with antigravity in both directions: anchoring is what
 * keeps mcp(polyglots/tm) from passing for tm_lookup, and the token count is
 * what keeps a server-wide mcp(polyglots), which does not work, from passing
 * at all. Nothing is trimmed or case-folded, because nothing says antigravity
 * does either, and passing a rule it then ignores is the failure this check is
 * for. A token that is not a valid expression matches nothing.
 */
export function antigravityRuleCovers(given: string, wanted: string): boolean {
  const target = MCP_RULE.exec(given)?.[1]
  const need = MCP_RULE.exec(wanted)?.[1]
  if (target === undefined || need === undefined) return false
  const tokens = target.split('/')
  const names = need.split('/')
  if (tokens.length !== names.length) return false
  return tokens.every((token, i) => {
    try {
      return new RegExp(`^(?:${token})$`).test(names[i]!)
    } catch {
      return false
    }
  })
}

/**
 * Which binary a provider runs, and why.
 *
 * POLYGLOTS_AGENT_BIN applies to whichever provider is in use.
 * POLYGLOTS_CLAUDE_BIN is the older name and applies to claude only: it used
 * to win for antigravity too, which drove the claude binary with
 * antigravity's argv and failed in a way that named neither variable. An
 * empty value counts as unset, as `||` treated it before this existed.
 */
export function resolveAgentBin(
  provider: ReviewProvider,
  env: NodeJS.ProcessEnv,
): { bin: string; source: BinSource } {
  if (env.POLYGLOTS_AGENT_BIN) return { bin: env.POLYGLOTS_AGENT_BIN, source: 'POLYGLOTS_AGENT_BIN' }
  if (provider === 'claude' && env.POLYGLOTS_CLAUDE_BIN) {
    return { bin: env.POLYGLOTS_CLAUDE_BIN, source: 'POLYGLOTS_CLAUDE_BIN' }
  }
  return { bin: SPECS[provider].bin, source: 'default' }
}

/**
 * The `bin` a run should be given: the override, or undefined so the spec's
 * own default applies. Undefined rather than the default name, so a run with
 * no override passes exactly what it passed before.
 */
export function agentBinOverride(provider: ReviewChoice, env: NodeJS.ProcessEnv): string | undefined {
  // A local model is not spawned, and with no reviewer nothing is, so there
  // is no binary to override.
  if (provider === 'local' || provider === 'none') return undefined
  const { bin, source } = resolveAgentBin(provider, env)
  return source === 'default' ? undefined : bin
}

/**
 * The model a provider will actually use, when the choice is not ours.
 *
 * antigravity reads its model from its own settings file, and without a choice
 * made here polyglots passes no --model, so every verdict it has ever formed was recorded under a bare
 * `antigravity` whatever was behind it. Changing that setting from Flash to
 * Pro would then serve one engine's opinions as the other's, which is exactly
 * the failure that made every `antigravity` row before 0.9.8 Claude's work
 * under another name. An engine id has one job: to name the engine.
 *
 * Read rather than passed on to the CLI. Handing the name back as --model
 * would mean betting a run on our spelling of it matching theirs, and the
 * value is wanted for the key, not for the invocation.
 *
 * Reasoning effort rides along inside the name, as "Gemini 3.8 Flash
 * (Medium)", so this one field covers both and a change to either is visible.
 *
 * Fails open, the way the build guard does. A missing, unreadable or
 * surprising settings file yields undefined and the run is recorded under the
 * bare provider name, which is what every row written before this already
 * uses. A review must not stop because another tool's configuration moved.
 */
export function configuredModel(provider: ReviewProvider, home: string = homedir()): string | undefined {
  if (provider !== 'antigravity') return undefined
  try {
    const raw = readFileSync(join(antigravityDir(home), 'settings.json'), 'utf8')
    const model: unknown = (JSON.parse(raw) as { model?: unknown }).model
    return typeof model === 'string' && model.trim().length > 0 ? model : undefined
  } catch {
    return undefined
  }
}

/**
 * --model as every reader of it takes it: trimmed, and blank read as unset.
 *
 * An empty or blank --model is no flag, as a blank model in config.toml is no
 * model. Passed on as a flag it would have beaten every other source and then
 * been dropped by the argv builder, leaving the run on codex's own choice
 * while the engine id claimed an empty one came from the flag. One function
 * for the engine id and the spawn both: when each normalised on its own, a
 * blank flag the id ignored still reached a claude or antigravity spawn.
 */
export function flagModelOf(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim()
  return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

/** Where a resolved model came from, for the hints that name codex's, and for agentSpawnModel. */
export type ModelSource = 'flag' | 'polyglots config' | 'codex config' | 'codex default' | 'agent settings'
export type EffortSource = Exclude<ModelSource, 'flag' | 'agent settings'>

export interface AgentModel {
  model?: string
  // A string, not CodexEffort: one from codex's own config.toml is passed
  // through unchecked, since codex is the one that knows its values.
  effort?: string
  modelFrom?: ModelSource
  effortFrom?: EffortSource
}

/**
 * The model, and for codex the effort, a run will pass, and where each came
 * from.
 *
 * For codex polyglots has no default of its own: model access depends on the
 * ChatGPT plan, so a model chosen here would fail every batch for anyone
 * whose plan lacks it. Each value is resolved on its own, so a polyglots
 * effort can sit beside codex's own model. config.toml is read by us because
 * --ignore-user-config stops codex reading it. An effort there is passed as
 * it stands, even one outside CODEX_EFFORTS: it is codex's file, a newer codex
 * may accept a value this build cannot name, and codex validates it, so the
 * model check catches one it refuses. Reading an unknown value as unset would
 * have run at codex's default while the person's file asked for another.
 * Nothing resolved is
 * 'codex default': no flag, and codex picks.
 *
 * claude and antigravity take the flag, then polyglots config. Without either
 * they pick for themselves: antigravity by its settings file, which is read
 * only for the engine id, and claude in a way that cannot be asked about.
 */
export function agentModel(
  provider: ReviewProvider,
  config: PolyglotsConfig,
  rawFlagModel?: string,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): AgentModel {
  const flagModel = flagModelOf(rawFlagModel)
  if (provider !== 'codex') {
    if (flagModel !== undefined) return { model: flagModel, modelFrom: 'flag' }
    const chosen = config[provider]?.model
    if (chosen !== undefined) return { model: chosen, modelFrom: 'polyglots config' }
    const theirs = configuredModel(provider, home)
    return theirs === undefined ? {} : { model: theirs, modelFrom: 'agent settings' }
  }
  const own = config.codex ?? {}
  const theirs = codexSettings(env, home)
  const theirEffort = theirs.effort === '' ? undefined : theirs.effort
  const model: Pick<AgentModel, 'model' | 'modelFrom'> =
    flagModel !== undefined
      ? { model: flagModel, modelFrom: 'flag' }
      : own.model !== undefined
        ? { model: own.model, modelFrom: 'polyglots config' }
        : theirs.model !== undefined && theirs.model !== ''
          ? { model: theirs.model, modelFrom: 'codex config' }
          : { modelFrom: 'codex default' }
  const effort: Pick<AgentModel, 'effort' | 'effortFrom'> =
    own.effort !== undefined
      ? { effort: own.effort, effortFrom: 'polyglots config' }
      : theirEffort !== undefined
        ? { effort: theirEffort, effortFrom: 'codex config' }
        : { effortFrom: 'codex default' }
  return { ...model, ...effort }
}

/**
 * The oldest codex this build has been driven against. doctor warns below it
 * and never refuses: an older codex may well work, and the check that decides
 * that is the run's own first batch, not a version string.
 */
export const MIN_CODEX_VERSION = '0.155.1'

/**
 * True when a `codex --version` line names a version below the minimum. A
 * line with no x.y.z in it is not a verdict either way, so it is not below:
 * a warning about a number we could not read would only be noise.
 */
export function codexBelowMinimum(versionLine: string | undefined): boolean {
  const found = /(\d+)\.(\d+)\.(\d+)/.exec(versionLine ?? '')
  if (!found) return false
  const have = [Number(found[1]), Number(found[2]), Number(found[3])]
  const want = MIN_CODEX_VERSION.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if (have[i]! !== want[i]!) return have[i]! < want[i]!
  }
  return false
}

// What an unresolved value is called wherever it is named. "its default
// model (codex default)" said the same thing twice, and "its" had no clear
// owner in a sentence that began with codex. One spelling for every surface.
export const CODEX_DEFAULT_MODEL = "codex's default model"
export const CODEX_DEFAULT_EFFORT = "codex's default effort"

/**
 * What codex will use, as the words every surface shares: the hint when codex
 * becomes the provider, doctor, and the AI agents screen. A value that did not
 * resolve is codex's to pick, and is said as that rather than left blank.
 */
export function codexChoiceText(resolved: AgentModel): { model: string; effort: string } {
  return {
    model: resolved.model === undefined ? CODEX_DEFAULT_MODEL : `${resolved.model} (${resolved.modelFrom ?? 'codex default'})`,
    effort: resolved.effort === undefined ? CODEX_DEFAULT_EFFORT : `${resolved.effort} (${resolved.effortFrom ?? 'codex default'})`,
  }
}

export function codexHint(resolved: AgentModel): string {
  const text = codexChoiceText(resolved)
  return `codex will use ${text.model}, effort ${text.effort}. To choose another model: polyglots config set codex.model <name>`
}

/**
 * The label engineId puts after `codex:`. Both parts name the engine, since
 * the same model at another effort does not reach the same verdicts, and a
 * part that resolved to nothing is left out rather than guessed, so nothing
 * at all gives a bare `codex`, as antigravity does when its settings are
 * unreadable.
 */
export function codexEngineLabel(model?: string, effort?: string): string | undefined {
  if (model && effort) return `${model} (${effort})`
  if (model) return model
  if (effort) return `(${effort})`
  return undefined
}

/**
 * What an engine id records for a resolved agent model: codex names model and
 * effort, the others the model alone, and antigravity's by the one name that a
 * model has there however it was chosen (agyModelLabel).
 */
export function agentEngineLabel(provider: ReviewProvider, resolved: AgentModel): string | undefined {
  if (provider === 'codex') return codexEngineLabel(resolved.model, resolved.effort)
  return provider === 'antigravity' && resolved.model !== undefined ? agyModelLabel(resolved.model) : resolved.model
}

/**
 * The model and effort to put on the spawn. codex gets what resolved, since
 * --ignore-user-config stops it reading its own config.toml. The others get
 * what was chosen, by the flag or in polyglots config: a model out of
 * antigravity's own settings is agy's to read again, and stands there by a
 * name that --model does not take.
 *
 * Refuses what is no id of a model. This is called before a run has begun, so
 * the person reads the reason once, and not three batches that failed.
 *
 * It takes what agentModel gave and nothing beside it. When it was handed the
 * flag as well, a choice added to one of the two alone would have had the
 * engine id name one model while another ran.
 */
export function agentSpawnModel(provider: ReviewProvider, resolved: AgentModel): Pick<AgentRunOptions, 'model' | 'effort'> {
  if (provider === 'codex') {
    return {
      ...(resolved.model === undefined ? {} : { model: usableModel('codex', resolved.model) }),
      ...(resolved.effort === undefined ? {} : { effort: resolved.effort }),
    }
  }
  return resolved.model === undefined || resolved.modelFrom === 'agent settings' ? {} : { model: usableModel(provider, resolved.model) }
}

// A name as agy shows it, which --model has always been let through with.
const AGY_NAME = /^[A-Za-z0-9][A-Za-z0-9. ]* \([A-Za-z]+\)$/

/**
 * The model as it goes on the command line. The settings of the app and
 * `config set` refuse what is no id, but config.json and codex's config.toml
 * are files that a person edits, and `--help` in one of them would be read as a
 * flag. Said here and not when the config is read: a mistake in one agent's
 * model would take every other command with it, the one that puts it right
 * included.
 */
export function usableModel(provider: ReviewProvider, model: string): string {
  if (isModelId(model) || (provider === 'antigravity' && AGY_NAME.test(model))) return model
  throw new AgentError(`The model ${JSON.stringify(model)} cannot be used for ${provider}, because it is not the id of a model. Choose another with: polyglots config set ${provider}.model <id>`)
}

export function providerSpec(name: ReviewProvider = DEFAULT_PROVIDER): ProviderSpec {
  return SPECS[name]
}

/** How often a batch is asked before it is given up (src/audit/audit.ts, src/commands/translate.ts). */
export const BATCH_ATTEMPTS = 2

/**
 * How long the agent can take over one batch, every attempt included. For a
 * name that is no agent's, or none, the longest that any of them can: whoever
 * asks is about to end a run that may be fine. `rules` is a run that asks no
 * agent (src/cli/json-events.ts).
 */
export function batchTimeLimitMs(provider?: string): number {
  if (provider === 'rules') return 0
  const names = provider !== undefined && isReviewProvider(provider) ? [provider] : PROVIDERS
  return BATCH_ATTEMPTS * Math.max(...names.map((name) => SPECS[name].defaultTimeoutMs))
}

// Written once per distinct schema and reused, keyed by content: the two
// schemas in this tree are module constants, so this writes two files for the
// life of the process rather than one per batch.
const schemaFiles = new Map<string, string>()

export function schemaArgument(spec: ProviderSpec, jsonSchema: unknown): string {
  const text = JSON.stringify(spec.prepareSchema ? spec.prepareSchema(jsonSchema) : jsonSchema)
  if (spec.schemaAs === 'inline') return text
  const digest = createHash('sha256').update(text).digest('hex').slice(0, 16)
  const cached = schemaFiles.get(digest)
  if (cached) return cached
  const path = join(tmpdir(), `polyglots-schema-${digest}.json`)
  writeFileSync(path, text, { encoding: 'utf8', mode: 0o600 })
  schemaFiles.set(digest, path)
  return path
}

/**
 * A warning about a batch size that will cost more than it saves, or undefined.
 *
 * Shrinking a batch is the obvious response to a timeout and it is the wrong
 * one here. Measured on real runs: a 25-entry batch drew 11 tool calls, while
 * 10-entry batches drew 22 to 31, so the smaller batch spent roughly six times
 * as many round trips per entry and still paid the same fixed cost of reading
 * the tool schemas at the start of each one. The agent grows more thorough as
 * it is given less to do.
 */
export function batchAdvice(provider: ReviewChoice | undefined, batchSize: number): string | undefined {
  // A local model's limit is its context, not tool round trips, and that
  // advice lives with the local reviewer (localBatchAdvice).
  if ((provider ?? DEFAULT_PROVIDER) !== 'antigravity') return undefined
  if (batchSize >= ANTIGRAVITY_MIN_BATCH) return undefined
  return `antigravity asks its tools one at a time, so a batch of ${batchSize} costs more round trips per entry than a batch of ${ANTIGRAVITY_MIN_BATCH}, not fewer. Raise the batch size rather than lowering it.`
}

// Below this, the per-entry cost climbs instead of falling.
export const ANTIGRAVITY_MIN_BATCH = 25
