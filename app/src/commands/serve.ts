import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { killAgents } from '../agent/children.js'
import { loadConfig } from '../config.js'
import { serveDir, serveFile, serveJobsDir } from '../paths.js'
import { routes } from '../serve/api/index.js'
import { finishParts } from '../serve/api/setup-parts.js'
import { stopWorks } from '../serve/api/setup-works.js'
import { checkAssets, loadAssets } from '../serve/assets.js'
import { cliLaunch, createJobManager } from '../serve/jobs.js'
import { isDropped, isRefused, localRequest } from '../serve/local-request.js'
import { createLoginItem, type LoginItem } from '../serve/login-item.js'
import { ApiError } from '../serve/router.js'
import { SERVE_PORT, type ServeHandle, type startServe } from '../serve/server.js'
import { watchInstalled } from '../serve/new-version.js'
import { defaultServices, type Services } from '../serve/services.js'
import { createSessions, loadSecret, localCall, signInUrl, WrongServerError } from '../serve/session.js'
import type { AskingBrowser } from '../serve/open-page.js'
import { openSignInPage, sweepSignInPages } from '../serve/sign-in.js'
import { BUILD, fullVersion, isNewerBuild, type Build } from '../version.js'

// `polyglots serve`: starts the web interface, or finds the one that runs.
//
// There is one server for each port, and the port is fixed, so a second
// command is ordinary: the shortcut runs `serve --open` each time. It uses the
// server that is there, unless that one is of another version and idle, as
// after an update, when it is replaced.
//
// Health says who is on the port, but anybody can say so. It decides only
// what to try: the server then has to prove itself (localCall) before
// anything it says is used or printed.

const EXIT_OK = 0
const EXIT_ERROR = 1

const PROBE_LIMIT = 4 * 1024
const PROBE_TIMEOUT_MS = 5000
// A server that agreed to stop has only its sockets to close.
const STOP_WAIT_MS = 10_000
const STOP_LOOK_MS = 100
// The port can change hands between a look and what follows from it, when two
// commands start at once or a server ends just then. Each such loss is
// followed by another look, but not without end.
const TRIES = 3
const LOOK_AGAIN_MS = 100
// The first start after an update can take long: a virus scanner reads every
// file of it.
const START_WAIT_MS = 60_000
const KEEP_LOG_BYTES = 256 * 1024

export interface ServeFlags {
  // Default SERVE_PORT.
  port?: number
  open?: boolean
  // Has a process of its own run the server, and ends once that answers.
  background?: boolean
  stop?: boolean
  // false: never stop for being idle.
  idleStop?: boolean
}

export interface RunningServer {
  polyglots: true
  version: string
  // Absent for one from before builds had it, and for one that runs from its source.
  built?: number
  pid: number
  runs: number
}

export type Probed = RunningServer | 'other' | 'free'

export interface ServeDeps {
  probe(port: number): Promise<Probed>
  start: typeof startServe
  // Given the address of a file, never the one that signs in (src/serve/sign-in.ts).
  openBrowser(address: string, opts?: { browser?: AskingBrowser }): Promise<boolean>
  out(line: string): void
  err(line: string): void
  // Seams for tests. The defaults are a proven call with this person's
  // secret, the first SIGINT or SIGTERM, and ten seconds.
  call?(port: number, path: string, body?: unknown): Promise<unknown>
  untilStopped?(): Promise<void>
  stopWaitMs?: number
  startWaitMs?: number
  startApart?(args: string[]): Promise<Ended>
  // The default is the computer's own. It leaves that alone in a test, which
  // has POLYGLOTS_HOME set.
  loginItem?: Pick<LoginItem, 'reconcile'>
  // The one that runs, unless a test says another.
  build?: Build
  // Before the server starts, for one that no terminal has started
  // (src/serve/shell-path.ts). Only the command line gives it: a test must not
  // run the developer's shell.
  readPath?(): Promise<void>
}

/** How a server in a process of its own ended, and what it said. */
export interface Ended {
  code: number
  said: string
}

/**
 * Who says they are on the port. A hint only: see above. A server that closes
 * drops the connections it has, and must not be taken for another program, so
 * a dropped one is followed by another look.
 */
export async function probeServer(port: number): Promise<Probed> {
  for (let tries = 1; ; tries++) {
    const found = await probeOnce(port)
    if (found !== 'dropped') return found
    if (tries === TRIES) return 'other'
    await sleep(LOOK_AGAIN_MS)
  }
}

async function probeOnce(port: number): Promise<Probed | 'dropped'> {
  try {
    const { status, body } = await localRequest(port, '/api/health', { limit: PROBE_LIMIT, timeoutMs: PROBE_TIMEOUT_MS })
    const { polyglots, version, built, pid, runs } = (JSON.parse(body) ?? {}) as Partial<RunningServer>
    const known =
      status === 200 &&
      polyglots === true &&
      // It is printed, and a terminal obeys more than letters.
      typeof version === 'string' &&
      /^[\w.+-]{1,64}$/.test(version) &&
      typeof pid === 'number' &&
      typeof runs === 'number'
    return known ? { polyglots, version, ...(typeof built === 'number' ? { built } : {}), pid, runs } : 'other'
  } catch (err) {
    if (isRefused(err)) return 'free'
    // Anything else is something that took the connection and is not ours.
    return isDropped(err) ? 'dropped' : 'other'
  }
}

type Asked = { value: unknown } | { refused: ApiError } | 'other' | 'gone'

function provenCall(): NonNullable<ServeDeps['call']> {
  const secret = loadSecret()
  return (port, path, body) => localCall(port, secret, 'POST', path, body)
}

/** 'gone' when the server left meanwhile. Any other failure is thrown, or it would be taken for that. */
async function ask(port: number, path: string, deps: Pick<ServeDeps, 'call'>, body?: unknown): Promise<Asked> {
  // Outside the try: a secret that cannot be read is not a server that left.
  const call = deps.call ?? provenCall()
  try {
    return { value: await call(port, path, body) }
  } catch (err) {
    if (err instanceof WrongServerError) return 'other'
    if (err instanceof ApiError) return { refused: err }
    if (isRefused(err) || isDropped(err)) return 'gone'
    throw new Error(`Could not ask the web interface on port ${port}: ${message(err)}`, { cause: err })
  }
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const address = (port: number): string => `http://127.0.0.1:${port}/`
const openCommand = (port: number): string => `polyglots serve --open${port === SERVE_PORT ? '' : ` --port ${port}`}`

// unproven: who a server that failed to prove itself says it is.
function refusePort(port: number, deps: ServeDeps, unproven?: RunningServer): number {
  deps.err(`Port ${port} is in use by another program. Choose another port with --port <number>.`)
  if (unproven) {
    deps.err(
      `It says that it is polyglots, process ${unproven.pid}, but could not prove that it is yours. Another user of this computer may run it, or it started before your serve-secret file was replaced. If it is yours, end that process yourself, but it may have a run going.`,
    )
  }
  return EXIT_ERROR
}

/** Whether the server with this pid left the port in time. */
async function waitForEnd(port: number, pid: number, deps: ServeDeps): Promise<boolean> {
  const until = performance.now() + (deps.stopWaitMs ?? STOP_WAIT_MS)
  do {
    const found = await deps.probe(port)
    // Another pid is the next server, as when two commands take over at once.
    // 'other' is not an end: a server that closes drops a connection too.
    if (found === 'free' || (found !== 'other' && found.pid !== pid)) return true
    await sleep(STOP_LOOK_MS)
  } while (performance.now() < until)
  deps.err(`The web interface on port ${port} did not stop. End its process (${pid}) and try again.`)
  return false
}

async function stopRunning(port: number, deps: ServeDeps): Promise<number> {
  const found = await deps.probe(port)
  if (found === 'free') {
    deps.out(`The web interface is not running on port ${port}.`)
    return EXIT_OK
  }
  if (found === 'other') return refusePort(port, deps)
  const asked = await ask(port, '/api/system/stop', deps, { pid: found.pid })
  if (asked === 'other') return refusePort(port, deps, found)
  if (asked !== 'gone' && 'refused' in asked) {
    deps.err(asked.refused.message)
    return EXIT_ERROR
  }
  if (!(await waitForEnd(port, found.pid, deps))) return EXIT_ERROR
  deps.out('The web interface stopped.')
  return EXIT_OK
}

/** Opens the sign-in page and says where it is. Whether a browser opened. */
async function openPage(url: string, deps: ServeDeps, browser?: AskingBrowser): Promise<boolean> {
  const { file, opened, note } = await openSignInPage(url, (address) => (browser === undefined ? deps.openBrowser(address) : deps.openBrowser(address, { browser })))
  if (note !== undefined) deps.out(note)
  // Said in every case: an opener that found a program to start says yes,
  // though the program may be an editor, or a browser that cannot read the
  // file. The path and not the address, since terminals are logged and the
  // address holds the code.
  deps.out(`If no page opens, open ${file} in your browser.`)
  return opened
}

/** openPage for --open, where a page that cannot be written is no reason to end the server. */
async function openForCommand(port: number, code: string, deps: ServeDeps): Promise<void> {
  try {
    await openPage(signInUrl(port, encodeURIComponent(code)), deps)
  } catch (err) {
    deps.err(`Could not write the sign-in page: ${message(err)}`)
  }
}

/** What doctor says of the web interface. */
export type WebInterface = (
  | ({ state: 'running'; port: number } & Omit<RunningServer, 'polyglots'>)
  | { state: 'stopped' }
  | { state: 'port-taken'; port: number }
  | { state: 'unknown'; problem: string }
) & {
  // By the login item itself and not by the setting, which can say otherwise.
  startsAtSignIn?: true
}

/** The port in the file of the last server that started, which one that was killed leaves behind. */
function recordedPort(): number | undefined {
  try {
    const { port } = JSON.parse(readFileSync(serveFile(), 'utf8')) as { port?: unknown }
    return Number.isInteger(port) && (port as number) > 0 && (port as number) < 65_536 ? (port as number) : undefined
  } catch {
    return undefined
  }
}

/** Whether the web interface runs, on the port it wrote down or the usual one. Never throws. */
export async function findServer({ loginItem, ...deps }: FindDeps = {}): Promise<WebInterface> {
  const found = await lookForServer(deps)
  try {
    return (loginItem ?? createLoginItem()).isOn() ? { ...found, startsAtSignIn: true } : found
  } catch {
    // A folder that cannot be read. It is no fault of the server's.
    return found
  }
}

type FindDeps = Partial<Pick<ServeDeps, 'probe' | 'call'>> & { loginItem?: Pick<LoginItem, 'isOn'> }

async function lookForServer({ probe = probeServer, call }: Omit<FindDeps, 'loginItem'>): Promise<WebInterface> {
  let answer: WebInterface = { state: 'stopped' }
  for (const port of new Set([recordedPort() ?? SERVE_PORT, SERVE_PORT])) {
    const found = await probe(port)
    if (found === 'free') continue
    if (found === 'other') {
      // On the port of an old file it is no trouble: the next start does not go
      // there.
      if (port === SERVE_PORT) answer = { state: 'port-taken', port }
      continue
    }
    try {
      // The code is not used, and nobody else learns of it. It is asked for
      // because the server proves itself on the way.
      const asked = await ask(port, '/api/session/code', call ? { call } : {})
      if (asked === 'other') answer = { state: 'port-taken', port }
      else if (asked !== 'gone') return { state: 'running', port, version: found.version, pid: found.pid, runs: found.runs }
    } catch (err) {
      answer = { state: 'unknown', problem: message(err) }
    }
  }
  return answer
}

/** The first SIGINT or SIGTERM. The listeners go with it, so a second one during a slow close still kills. */
function untilSignal(): { stopped: Promise<void>; dispose(): void } {
  let dispose = (): void => {}
  const stopped = new Promise<void>((resolve) => {
    const stop = (): void => {
      dispose()
      resolve()
    }
    dispose = () => {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  })
  return { stopped, dispose }
}

/**
 * Runs `polyglots serve` in a process of its own, which has no window, stays
 * when this one ends, and writes its lines to a file. They hold no code: see
 * openPage. The promise is over when that process is.
 */
function startApart(args: string[]): Promise<Ended> {
  const launch = cliLaunch()
  const log = join(serveDir(), 'server.log')
  mkdirSync(serveDir(), { recursive: true })
  const sizeOf = (): number => statSync(log, { throwIfNoEntry: false })?.size ?? 0
  // Not emptied: a server that was started at the same time may write to it.
  if (sizeOf() > KEEP_LOG_BYTES) rmSync(log, { force: true })
  const before = sizeOf()
  // Asked for when that process ends, which can be long after the command has
  // its answer, and the file gone by then.
  const said = (): string => {
    try {
      return readFileSync(log).subarray(before).toString('utf8').trim()
    } catch {
      return ''
    }
  }
  const out = openSync(log, 'a', 0o600)
  return new Promise((resolve) => {
    const child = spawn(launch.command, [...launch.args, 'serve', ...args], { detached: true, stdio: ['ignore', out, out], windowsHide: true })
    closeSync(out)
    child.once('error', (err) => resolve({ code: EXIT_ERROR, said: err.message }))
    child.once('exit', (code) => resolve({ code: code ?? EXIT_ERROR, said: said() }))
    child.unref()
  })
}

const apartArgs = (port: number, flags: ServeFlags): string[] => ['--port', String(port), ...(flags.idleStop === false ? ['--no-idle-stop'] : [])]

/** Starts the server for a caller that does not stay: the shortcut and the login item of Windows. 'taken' when somebody else got the port first. */
async function startInBackground(port: number, flags: ServeFlags, deps: ServeDeps): Promise<number | 'taken'> {
  let ended: Ended | undefined
  void (deps.startApart ?? startApart)(apartArgs(port, flags)).then((how) => (ended = how))
  const until = performance.now() + (deps.startWaitMs ?? START_WAIT_MS)
  do {
    const found = await deps.probe(port)
    if (found !== 'free' && found !== 'other') return useRunning(port, found, flags, deps, true)
    // It uses the server of another command then, as this one is about to.
    if (ended?.code === EXIT_OK) return 'taken'
    if (ended !== undefined) {
      deps.err(ended.said === '' ? 'The web interface could not start.' : ended.said)
      return EXIT_ERROR
    }
    await sleep(LOOK_AGAIN_MS)
  } while (performance.now() < until)
  deps.err('The web interface did not start in time. Try again.')
  return EXIT_ERROR
}

/** The setting, or undefined while the file cannot be read: that is no answer of the person's. */
function startsAtSignIn(): boolean | undefined {
  try {
    return loadConfig().startAtSignIn === true
  } catch {
    return undefined
  }
}

/** The setting and the login item, each after the other: an item that the person has deleted is a no, and Settings shows it. */
async function agreeOnSignIn(isWanted: boolean, loginItem: Pick<LoginItem, 'reconcile'>, services: Services): Promise<void> {
  if ((await loginItem.reconcile(isWanted)) === isWanted) return
  services.saveConfig({ startAtSignIn: false })
  services.changes.tell('settings')
}

/** Starts the server and stays until it ends. 'taken' when somebody else got the port first. */
async function startHere(port: number, flags: ServeFlags, deps: ServeDeps): Promise<number | 'taken'> {
  await deps.readPath?.()
  // For this start alone: a token that outlived its server would be worth
  // something to whoever listens on the port next.
  const sessions = createSessions(loadSecret())
  const onError = (err: Error): void => deps.err(`web interface: ${err.message}`)
  // Takes up the runs that an earlier server left going.
  const jobs = createJobManager({ dir: serveJobsDir(), onError })
  // Until that process ends, which is when it was refused the port or failed.
  let hasSuccessor = false
  const startInstalled = (): Promise<Ended> => {
    hasSuccessor = true
    return (deps.startApart ?? startApart)(apartArgs(port, flags)).finally(() => (hasSuccessor = false))
  }
  const services = defaultServices({ jobs, sessions, onError, startInstalled })
  let server: ServeHandle
  try {
    server = await deps.start({
      port,
      routes,
      services,
      assets: await loadAssets(),
      sessions,
      runningJobs: () => jobs.running(),
      staysUp: () => startsAtSignIn() === true,
      openSignIn: async (url, browser) => {
        if (!(await openPage(url, deps, browser))) throw new Error('no browser opened for the page that asked for a sign-in')
      },
      onError,
      ...(flags.idleStop === false ? { idleMs: false } : {}),
    })
  } catch (err) {
    jobs.close()
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') return 'taken'
    throw err
  }
  const endSweep = sweepSignInPages(server.port)
  const endWatch = watchInstalled(services)
  const signal = deps.untilStopped ? { stopped: deps.untilStopped(), dispose: () => {} } : untilSignal()
  try {
    deps.out(`Web interface at ${server.url}. Press Ctrl+C to stop.`)
    // Once somebody can see it, and not before the port is this server's.
    finishParts(services)
    const isWanted = startsAtSignIn()
    // Not waited for: Windows takes its time, and nothing here depends on it.
    if (isWanted !== undefined) void agreeOnSignIn(isWanted, deps.loginItem ?? createLoginItem(), services).catch(onError)
    if (flags.open) await openForCommand(server.port, sessions.issueCode(), deps)
    const end = await Promise.race([signal.stopped.then(() => 'stopped' as const), server.done.then(() => 'closed' as const)])
    // A terminal that it ran in has nothing to do with the new one.
    if (end === 'closed' && hasSuccessor) deps.out('The new version takes over, and runs in the background. Stop it with: polyglots serve --stop')
    else deps.out(end === 'stopped' ? 'Stopped' : `The web interface closed. Open it again with: ${openCommand(server.port)}`)
    return EXIT_OK
  } finally {
    signal.dispose()
    // No run from here on, though the server still answers for a moment.
    jobs.closing()
    // While there is somebody to hear it: else a page finds out by itself, and
    // cannot tell it from a fault. It goes out with the next turn, and what
    // follows would cut it off in this one.
    services.changes.tell('stopping')
    await new Promise((resolve) => setImmediate(resolve))
    // Before the server, so nothing that is still on its way starts a run. The
    // runs go on, and the next server takes them up.
    jobs.close()
    // What the server does itself ends with it: the import of a file and the
    // setup of an AI, each in a process of its own. The second is for one that
    // does not listen. It knows nothing of the runs, which nobody tracked.
    stopWorks(services)
    killAgents()
    await server.close()
    endSweep()
    endWatch()
  }
}

/** Whether that server is to make way: one of another version, as ever, and an older build of this one. */
const isOutdated = (found: RunningServer, { build = BUILD }: ServeDeps): boolean => found.version !== build.version || isNewerBuild(build, found)

/** Uses the server that runs. 'taken' when it was gone by then. */
async function useRunning(port: number, found: RunningServer, flags: ServeFlags, deps: ServeDeps, isNew = false): Promise<number | 'taken'> {
  // Asked for even when no page is to open, because the server proves itself
  // on the way.
  const asked = await ask(port, '/api/session/code', deps)
  if (asked === 'gone') return 'taken'
  if (asked === 'other') return refusePort(port, deps, found)
  const code = 'value' in asked ? (asked.value as { code?: unknown } | null | undefined)?.code : undefined
  if (typeof code !== 'string') {
    deps.err('refused' in asked ? asked.refused.message : `The web interface on port ${port} gave no sign-in code.`)
    return EXIT_ERROR
  }
  deps.out(`The web interface ${isNew ? '' : 'already '}runs at ${address(port)}.`)
  if (isOutdated(found, deps)) {
    const build = deps.build ?? BUILD
    const isSame = found.version === build.version
    deps.out(`It is ${isSame ? 'an older build of ' : ''}polyglots ${found.version} and has a run or other work going. The update to ${isSame ? 'this build' : fullVersion(build)} takes effect when that ends and you start it again.`)
  }
  if (flags.open) await openForCommand(port, code, deps)
  return EXIT_OK
}

/** Runs the command to its end, which for a server started here is the server's, and gives the exit code. */
export async function serve(flags: ServeFlags, deps: ServeDeps): Promise<number> {
  const port = flags.port ?? SERVE_PORT
  if (flags.stop) return stopRunning(port, deps)
  for (let tries = 0; tries < TRIES; tries++) {
    const found = await deps.probe(port)
    if (found === 'other') return refusePort(port, deps)
    if (found !== 'free' && isOutdated(found, deps)) {
      // Also while it has a run, and will refuse: it learns by this which
      // version waits, and its pages say so.
      // After a look at its own page files, without which it could not take the
      // place of a server that works. In a checkout without a build it is the
      // build that can still fail, and to do that here doubled every start.
      checkAssets()
      const asked = await ask(port, '/api/system/stop', deps, { ...(deps.build ?? BUILD), pid: found.pid })
      if (asked === 'other') return refusePort(port, deps, found)
      if (asked === 'gone' || !('refused' in asked)) {
        if (!(await waitForEnd(port, found.pid, deps))) return EXIT_ERROR
        continue
      }
      if (asked.refused.status !== 409) {
        deps.err(asked.refused.message)
        return EXIT_ERROR
      }
      // Because a run has started since, and then it is used, as below, or
      // because it is not the one that was looked at.
      const now = await deps.probe(port)
      if (now === 'free' || now === 'other' || now.pid !== found.pid) continue
    }
    const end = found === 'free' ? await (flags.background ? startInBackground : startHere)(port, flags, deps) : await useRunning(port, found, flags, deps)
    if (end !== 'taken') return end
  }
  deps.err(`Port ${port} keeps changing hands. Try again, or choose another port with --port <number>.`)
  return EXIT_ERROR
}
