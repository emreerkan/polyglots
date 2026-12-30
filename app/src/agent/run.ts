import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { findOnPath, killTree, spawnPlan, type SpawnPlan } from '../spawn-plan.js'
import { agyLogsBetween } from '../logs/debug.js'
import { currentRunLog, type RunLog } from '../logs/run-log.js'
import { trackAgent } from './children.js'
import {
  AgentError,
  providerSpec,
  schemaArgument,
  usableModel,
  type AgentRunOptions,
  type ProviderSpec,
} from './providers.js'
import { excerpt } from '../logs/excerpt.js'
import { MCP_ENV, withServerEnv } from '../mcp/config.js'
import { normalizeLocale } from '../tmx/parse.js'

export {
  AgentError,
  agentModel,
  codexEngineLabel,
  configuredModel,
  MCP_TOOLS,
  PROVIDERS,
  DEFAULT_PROVIDER,
  isReviewProvider,
  providerSpec,
  schemaArgument,
  type AgentRunOptions,
  type ProviderSpec,
} from './providers.js'

const STDERR_EXCERPT = 500
const DEFAULT_KILL_GRACE_MS = 2_000

// The id an agent prints for its conversation, so a line here can be matched to
// the agent's own log. Absent when stdout is not a whole envelope.
function sessionOf(stdout: string): string | null {
  try {
    const env = JSON.parse(stdout) as Record<string, unknown>
    const id = env.conversation_id ?? env.session_id
    return typeof id === 'string' ? id : null
  } catch {
    return null
  }
}

// Read defensively: a usage line is worth nothing next to the agent-exit line
// it would cost if a reader threw on a stream it did not expect.
function usageOf(spec: ProviderSpec, stdout: string): { usage: Record<string, number> } | undefined {
  try {
    const usage = spec.usage?.(stdout)
    return usage === undefined ? undefined : { usage }
  } catch {
    return undefined
  }
}

// What a debug run keeps of one call, named by the same batch and attempt the
// agent lines carry, so a file and its agent-exit line are matched by name.
// Every write is its own try: a debug file is never worth a run, and one that
// cannot be written must not take the others with it.
function debugStem(log: RunLog | undefined, call: { batch: number; attempt: number } | undefined): string | undefined {
  if (!log?.debugDir || !call) return undefined
  return join(log.debugDir, `batch-${String(call.batch).padStart(3, '0')}-attempt-${call.attempt}`)
}

function saveDebug(path: string, write: (path: string) => void): void {
  try {
    mkdirSync(dirname(path), { recursive: true })
    write(path)
  } catch {
    // ignored: see debugStem
  }
}

// The calls in debug mode that have not closed yet, each with what writes its
// output so far. Writing on close covers a timeout and an early answer, but
// not the endings a person chooses: Ctrl+C and SIGTERM end the process by the
// signal's default action once stopOnSignal has killed the agents, and the app
// quits through process.exit(), whose exit hook kills them too. Both are over
// before any child's close event runs, so a hung call that was given up on,
// which is the call debug mode exists to explain, kept only its prompt. The
// buffers are still in memory at that moment; flushDebugCaptures writes them
// synchronously from the signal handler and from the exit hook.
const debugFlushers = new Set<() => void>()
let flushHooked = false

/** Writes the output so far of every debug call still in flight. Synchronous, so it can run on exit and in a signal handler. */
export function flushDebugCaptures(): void {
  for (const flush of [...debugFlushers]) {
    try {
      flush()
    } catch {
      // ignored: see debugStem
    }
  }
}

// Where each agent call runs. Not the folder polyglots was started in, which
// is usually the one holding the .po files under review: an agent whose own
// settings approve every tool writes its scratch files wherever it is started,
// and antigravity, told by its prompt that there is no filesystem, left two
// dozen Python scripts and JSON files there in one morning's reviews. Its
// flags cannot stop that (--sandbox is bypassed on the model's say-so when
// always-proceed approves it, and --mode plan still writes), so the files are
// contained instead: an empty folder per call, removed when the call closes.
// Per call rather than per run, so two batches never see each other's files.
//
// A call this process never sees close, because the process ended first, is
// removed by the exit hook; one ended by a signal is left in the system's
// temporary folder, which is where a leftover belongs.
const workDirs = new Set<string>()
let workDirsHooked = false

function removeWorkDir(dir: string): void {
  workDirs.delete(dir)
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    // A folder Windows still holds open is the system's to clear.
  }
}

function makeWorkDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'polyglots-agent-'))
  workDirs.add(dir)
  if (!workDirsHooked) {
    workDirsHooked = true
    process.on('exit', () => [...workDirs].forEach(removeWorkDir))
  }
  return dir
}

export function buildAgentArgs(jsonSchema: unknown, opts: AgentRunOptions): string[] {
  const spec = providerSpec(opts.provider)
  if (opts.model) usableModel(spec.name, opts.model)
  return spec.buildArgs(schemaArgument(spec, jsonSchema), opts)
}

// A claude started from inside a Claude Code session inherits the variables
// that session exported to describe itself: that it is nested, how it was
// entered, its session id, the IDE port and the messaging socket it listens
// on. A child holding them thinks it belongs to the parent, so they are
// stripped and the child starts as a fresh CLI.
//
// This used to drop every name under the CLAUDE_CODE_ prefix, on the theory
// that the prefix meant "set by the parent". It does not. The same prefix
// carries what a user sets on purpose to make claude work at all:
// CLAUDE_CODE_USE_BEDROCK and CLAUDE_CODE_USE_VERTEX route requests to a cloud
// provider, CLAUDE_CODE_OAUTH_TOKEN is the headless credential from
// setup-token, and limits such as CLAUDE_CODE_MAX_OUTPUT_TOKENS tune it.
// Stripping those sent Bedrock and Vertex users to the first-party API and left
// token users with no credentials, so every batch failed with an auth error
// that pointed away from polyglots. The list below is the markers only, read
// off a live session's environment. A marker missing from it costs a child that
// can tell it is nested; a config variable wrongly on it costs a run that
// cannot authenticate, so the list errs towards being short.
//
// The prefix was never the whole story in the other direction either. claude
// exports CLAUDE_PID, AI_AGENT and CLAUDE_EFFORT to its children from the same
// place it sets CLAUDE_CODE_CHILD_SESSION, and none of them carries the
// prefix, so all three used to reach the reviewer: the parent's pid, a claim
// that an agent invoked it, and the effort the parent turn happened to run at.
const SESSION_MARKERS: ReadonlySet<string> = new Set([
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_BRIDGE_SESSION_ID',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_PID',
  'AI_AGENT',
  'CLAUDE_EFFORT',
])

export function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(env)) {
    if (SESSION_MARKERS.has(k)) continue
    out[k] = v
  }
  return out
}

export interface AgentOutput {
  stdout: string
  stderr: string
}

/**
 * How the agent CLI is started. Elsewhere the bin is spawned as named. On
 * Windows it is looked up first: an npm-installed claude is claude.cmd, and
 * Node, given the bare name, looks only for claude.com and claude.exe, so
 * every batch failed to spawn. A .cmd then goes through the shell (see
 * spawnPlan). A bin that is not found is left as named, so the spawn error
 * names what was asked for.
 */
export function agentSpawnPlan(bin: string, argv: string[], env: NodeJS.ProcessEnv, platform: NodeJS.Platform): SpawnPlan {
  const command = platform === 'win32' ? (findOnPath(bin, env, platform) ?? bin) : bin
  return spawnPlan(command, argv, platform)
}

/**
 * Runs the agent CLI to completion, prompt on stdin.
 *
 * Returns stderr alongside stdout rather than discarding it, because both
 * providers have a failure mode that exits zero and explains itself only
 * there: antigravity soft-denies a tool it was not permitted to call, and a
 * quota message arrives without a non-zero status.
 */
export function spawnAgent(argv: string[], prompt: string, opts: AgentRunOptions): Promise<AgentOutput> {
  const spec: ProviderSpec = providerSpec(opts.provider)
  const command = opts.bin ?? spec.bin
  const timeoutMs = opts.timeoutMs ?? spec.defaultTimeoutMs
  const killGraceMs = opts.killGraceMs ?? DEFAULT_KILL_GRACE_MS
  return new Promise((resolve, reject) => {
    // The run this call belongs to, found through AsyncLocalStorage rather than
    // an agent option (see run-log.ts). Outside a run, nothing is written.
    const log = currentRunLog()
    const call = log?.nextCall()
    const stem = debugStem(log, call)
    // Before the spawn, so a call that never gets as far as an answer, or
    // takes the process down with it, still leaves what it was asked.
    if (stem) saveDebug(`${stem}.prompt.txt`, (path) => writeFileSync(path, prompt))
    const env = childEnv(process.env)
    // For antigravity, whose lookup server is registered once and takes no
    // flag per run. agy starts it with its own environment (seen on 1.6.4,
    // headless and with --sandbox), so this is where a run says its locale.
    // It used to be written into the registration, and a run with another
    // --locale then looked everything up in the registered one, unsaid.
    if (opts.locale !== undefined) env[MCP_ENV.locale] = normalizeLocale(opts.locale)
    // The same way, and for the same reason. Never one that this process was
    // started with, which is another run's.
    if (opts.lookupsFile === undefined) delete env[MCP_ENV.lookups]
    else env[MCP_ENV.lookups] = opts.lookupsFile
    if (opts.glossaryOnly) env[MCP_ENV.glossaryOnly] = '1'
    else delete env[MCP_ENV.glossaryOnly]
    const plan = agentSpawnPlan(command, argv, env, process.platform)
    // A caller's own folder is kept, and is the caller's to clear.
    const workDir = opts.cwd === undefined ? makeWorkDir() : undefined
    const child = spawn(plan.file, plan.args, {
      cwd: opts.cwd ?? workDir,
      env,
      shell: plan.shell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    // Killed if this process ends first, so a hung agent is never left behind.
    trackAgent(child)
    const t0 = Date.now()
    log?.write('agent-spawn', { provider: spec.name, bin: command, pid: child.pid, timeoutMs, ...call })
    // Why polyglots ended the process, when it did. 'answered' is dropped when
    // close reports a clean exit (see below): an agent that printed its answer
    // and exited on its own an instant later was not killed by anyone.
    let killed: 'timeout' | 'answered' | null = null
    let stdout = ''
    let stderr = ''
    let settled = false
    let killTimer: NodeJS.Timeout | undefined
    let answeredTimer: NodeJS.Timeout | undefined
    // Close writes again with whatever arrived after a flush, so the files
    // always end with the most the call printed.
    const flushDebug = (): void => {
      if (!stem) return
      saveDebug(`${stem}.stdout.txt`, (path) => writeFileSync(path, stdout))
      saveDebug(`${stem}.stderr.txt`, (path) => writeFileSync(path, stderr))
      if (spec.name === 'antigravity') {
        for (const file of agyLogsBetween(t0, Date.now())) {
          saveDebug(`${stem}.agy-${basename(file)}`, (path) => copyFileSync(file, path))
        }
      }
    }
    if (stem) {
      debugFlushers.add(flushDebug)
      if (!flushHooked) {
        flushHooked = true
        process.on('exit', flushDebugCaptures)
      }
    }
    const stderrExcerpt = (): string => excerpt(stderr, STDERR_EXCERPT)
    // An agent reports a usage limit on stdout and exits non-zero, so a failure
    // whose stderr is empty still has its reason in hand. Reporting only stderr
    // turned "your quota ran out" into a bare exit code.
    const why = (): string => {
      const out = excerpt(stdout.trim(), STDERR_EXCERPT)
      const err = excerpt(stderr.trim(), STDERR_EXCERPT)
      return [err && `stderr: ${err}`, out && `stdout: ${out}`].filter(Boolean).join('; ') || 'no output'
    }

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      killed = 'timeout'
      if (plan.shell) {
        killTree(child.pid)
      } else {
        child.kill('SIGTERM')
        killTimer = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
        }, killGraceMs)
        killTimer.unref()
      }
      reject(new AgentError(`${spec.name} timed out after ${timeoutMs}ms; stderr: ${stderrExcerpt()}`, { stderr: stderrExcerpt() }))
    }, timeoutMs)

    child.stdin.on('error', () => {})
    child.stdin.end(prompt)

    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk
      // An agent that has printed its whole answer is done, whether or not it
      // ever exits (see answerComplete). It is killed outright: the one that
      // needs this ignores SIGTERM while it hangs. A provider with a grace is
      // left that long to exit first, so a normal exit is logged as one; the
      // answer is returned now either way, and close clears the timer.
      if (settled || !spec.answerComplete || !chunk.endsWith('\n') || !spec.answerComplete(stdout)) return
      settled = true
      clearTimeout(timer)
      const endAnswered = (): void => {
        killed = 'answered'
        if (plan.shell) killTree(child.pid)
        else child.kill('SIGKILL')
      }
      if (spec.answerExitGraceMs === undefined) endAnswered()
      else {
        // Unref'd: a CLI that is otherwise finished should not sit out the
        // grace, and trackAgent ends the child when this process exits.
        answeredTimer = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) endAnswered()
        }, spec.answerExitGraceMs)
        answeredTimer.unref()
      }
      resolve({ stdout, stderr })
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))

    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new AgentError(`failed to spawn ${command}: ${err.message}`, { stderr: stderrExcerpt() }))
    })

    // close fires for every ending, a kill included, and after the promise has
    // settled for a timeout or an early answer, so the line is written before
    // the settled check rather than after it. A bin that failed to spawn closes
    // too, with no pid and Node's negative errno as the code.
    child.on('close', (code, signal) => {
      log?.write('agent-exit', {
        pid: child.pid,
        ...call,
        ms: Date.now() - t0,
        code,
        signal,
        // The kill raced the agent's own exit and lost: it was already gone.
        // That is told by a clean exit, not by a missing signal. On Windows a
        // .cmd agent runs through the shell and is ended by taskkill /F, and
        // close then reports exit code 1 with no signal; keying this on the
        // signal logged every answered antigravity call there as an agent that
        // had failed by itself.
        killed: killed === 'answered' && code === 0 && signal === null ? null : killed,
        stdoutBytes: Buffer.byteLength(stdout),
        stderrBytes: Buffer.byteLength(stderr),
        session: sessionOf(stdout),
        // Only a provider that reports them, and only when it did: the field
        // is absent rather than empty, so a reader can tell the two apart.
        ...(usageOf(spec, stdout) ?? {}),
      })
      // On close rather than on the answer, so a timed-out or killed call
      // keeps everything it printed up to the end, which is the part that
      // says why it hung.
      debugFlushers.delete(flushDebug)
      flushDebug()
      if (workDir) removeWorkDir(workDir)
      if (killTimer) clearTimeout(killTimer)
      if (answeredTimer) clearTimeout(answeredTimer)
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code !== 0) {
        const how = code === null ? `signal ${signal}` : `exit code ${code}`
        reject(new AgentError(`${spec.name} exited with ${how}; ${why()}`, { stderr: stderrExcerpt() }))
        return
      }
      resolve({ stdout, stderr })
    })
  })
}

/**
 * The structured object the agent was asked for.
 *
 * stderr is folded into the error rather than dropped: the failure that
 * produces a well-formed envelope with nothing in it is a denied tool, and the
 * only account of which tool is on stderr.
 */
export function readAgentOutput(output: AgentOutput, opts: AgentRunOptions): unknown {
  const spec = providerSpec(opts.provider)
  try {
    return spec.readEnvelope(output.stdout)
  } catch (err) {
    if (err instanceof AgentError && output.stderr.trim()) {
      throw new AgentError(`${err.message}; stderr: ${excerpt(output.stderr.trim(), STDERR_EXCERPT)}`, {
        stderr: output.stderr,
      })
    }
    throw err
  }
}

// Long enough that a run of hours does not fill its event file with this, and
// short enough that a person who looks sees it move.
const LOOKUPS_EVERY_MS = 2_000

/**
 * The config of this one call, for the agents that are handed one. The run's
 * own is shared by all its calls, and by every other run on the machine: each
 * writes the same mcp.json as it starts. So what this run must not look up is
 * said here, or a run beside it would open it again, or lose its own lookups.
 */
function configOfCall(opts: AgentRunOptions, dir: string, file: string | undefined): string {
  // agy has its server registered and is handed nothing: it is told through
  // the environment, in spawnAgent.
  if (opts.provider === 'antigravity') return opts.mcpConfigPath
  try {
    const path = join(dir, 'mcp.json')
    let config = readFileSync(opts.mcpConfigPath, 'utf8')
    if (file !== undefined) config = withServerEnv(config, MCP_ENV.lookups, file)
    if (opts.glossaryOnly) config = withServerEnv(config, MCP_ENV.glossaryOnly, '1')
    writeFileSync(path, config, { mode: 0o600 })
    return path
  } catch (err) {
    // The run's own config has every lookup, and verdicts formed on those would
    // be kept as if they were not.
    if (opts.glossaryOnly) throw err
    // No count is worth a batch. What is wrong with the config, the agent says.
    return opts.mcpConfigPath
  }
}

/**
 * Starts the agent and waits for its answer, and tells meanwhile how often it
 * has used the lookup tools: a batch can take many minutes in which it prints
 * nothing, and that number is all there is to show that it works.
 *
 * The lookup server counts, since it is ours and no agent says it in the same
 * way, or at all before its end. Every call of an agent has a server of its own
 * and so a file of its own to count in, which is why the number is never that
 * of the file beside it. It is looked at now and then and not watched: a file
 * is watched in another way on every system. It is told only when it is
 * another one, and never after the answer.
 */
export async function askAgent(prompt: string, jsonSchema: unknown, opts: AgentRunOptions): Promise<AgentOutput> {
  const { onLookups } = opts
  if (onLookups === undefined && !opts.glossaryOnly) return spawnAgent(buildAgentArgs(jsonSchema, opts), prompt, opts)
  const dir = makeWorkDir()
  const file = onLookups && join(dir, 'lookups')
  const stopCounting = onLookups && file ? tellLookups(file, onLookups, opts.lookupsEveryMs ?? LOOKUPS_EVERY_MS) : () => {}
  try {
    const own = { ...opts, ...(file === undefined ? {} : { lookupsFile: file }), mcpConfigPath: configOfCall(opts, dir, file) }
    return await spawnAgent(buildAgentArgs(jsonSchema, own), prompt, own)
  } finally {
    stopCounting()
    removeWorkDir(dir)
  }
}

/** Looks at the count now and then, and tells it when it is another one. Gives what ends that. */
function tellLookups(file: string, onLookups: (count: number) => void, everyMs: number): () => void {
  let last = 0
  const timer = setInterval(() => {
    let now = 0
    try {
      now = statSync(file).size
    } catch {
      // Not there before the first.
    }
    if (now === last) return
    last = now
    onLookups(now)
  }, everyMs)
  timer.unref()
  return () => clearInterval(timer)
}

/**
 * The lookups of a batch over all of its attempts, each of which begins at
 * none. Gives what to hand to the next attempt.
 */
export function lookupsOfBatch(tell: (count: number) => void): () => (count: number) => void {
  let total = 0
  return () => {
    const before = total
    return (count) => {
      total = before + count
      tell(total)
    }
  }
}

export async function runAgent(prompt: string, jsonSchema: unknown, opts: AgentRunOptions): Promise<unknown> {
  return readAgentOutput(await askAgent(prompt, jsonSchema, opts), opts)
}
