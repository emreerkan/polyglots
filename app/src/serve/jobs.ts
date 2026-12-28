import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { batchTimeLimitMs } from '../agent/providers.js'
import { openJobsDb } from '../jobs/db.js'
import { isSinceBoot, stopRunsOf } from '../jobs/runs.js'
import { reasonIn } from '../logs/excerpt.js'
import { jobsDbFile } from '../paths.js'
import { killTree } from '../spawn-plan.js'
import type { ControlRequest, JobEvent, JobInfo, JobKind, JobState } from './api-types.js'
import { textForPage } from './page-text.js'

// The runs started from the page.
//
// A run is hours of paid work, and must not end because a window closed or
// the server stopped. So the server never runs one itself. It starts the
// command line as a process of its own, with no pipe between them, and the
// two talk through a folder: the run writes its events to one file
// (--json-events), the server writes one word to another (--control-file).
//
// All that is known of a job is therefore on disk, and a server that starts
// reads it back. Nothing here may be the only copy of a fact about a job.

export type { JobEvent, JobInfo, JobKind, JobState }

export interface StartOptions {
  /** The real paths of the files the job works on. */
  files?: string[]
  /** Those of the files it will write beside them. In a name, a `*` stands for what only the run will learn: see heldBy. */
  writes?: string[]
  /** The folder it runs in, which is where a fetch saves when the settings name none. Default: the server's own, which is any. */
  cwd?: string
}

export interface JobManager {
  /**
   * Starts polyglots with these arguments. They are built from checked values
   * and never taken from the page: a flag among them would be obeyed. Throws
   * when the program cannot be started, and a JobsClosedError when the server
   * is stopping.
   */
  start(kind: JobKind, args: string[], title: string, opts?: StartOptions): JobInfo
  /** The job that works on this file or will write it, and has not ended. */
  holderOf(file: string): JobInfo | undefined
  /** The files that start was given to work on, by their paths. Never for the page, which knows files by their ids: JobInfo.files is made of these in api/runs.ts. */
  pathsOf(id: string): string[]
  /** Every job, the newest first. */
  list(): JobInfo[]
  /**
   * The events after the one with this number, or all of them, and no more
   * than the limit: the file of a long run is large, and is read in one go.
   * Never one that the subscribers have not been told yet, so whoever
   * subscribes and asks in the same turn gets each event once.
   */
  events(id: string, after?: number, limit?: number): JobEvent[]
  subscribe(listener: (id: string, e: JobEvent) => void): () => void
  /**
   * Told of every new state of a job, the end of one that wrote no event
   * included, but not of the jobs that were there when the manager was made.
   * When an event makes the change, this comes first and the event reaches
   * the subscribers after it. For a new job it comes before start returns.
   */
  onChange(listener: (info: JobInfo) => void): () => void
  /**
   * Passes the word on to the run, which hears it between two batches. `end`
   * does not wait for that: the process is ended, and the batch it is in is
   * lost. Does nothing for a job that has ended, nor for one that was told to
   * stop, except to end it. Throws when a pause or a resume cannot be written.
   * A stop then counts all the same, is reported, and is written again.
   */
  control(id: string, word: ControlRequest['word']): void
  /** How many jobs have not ended; a paused one has not. */
  running(): number
  /** From here on no job starts. The others are still followed. */
  closing(): void
  /** Stops following the jobs, and starts none. Never stops a run. */
  close(): void
}

/** No job starts any more, because the server is stopping. */
export class JobsClosedError extends Error {
  constructor() {
    super('The web interface is stopping, so it starts no job.')
  }
}

export interface JobManagerOptions {
  dir: string
  // Default: this polyglots, by cliLaunch.
  launch?: { command: string; args: string[] }
  // How long a run has to obey a stop. It does so between two batches.
  // Default: as long as its agent can take over one, and STOP_SLACK_MS.
  stopGraceMs?: number
  // How long it then has to end after SIGTERM. Default 5 seconds.
  killAfterMs?: number
  // How long an ended job is kept. Default 14 days, as the run logs are.
  pruneAfterMs?: number
  // How long a job whose process is gone waits for its events file to be
  // readable, before it is shown as lost. Default 7 seconds.
  unreadableMs?: number
  // What went wrong with one job's files. The jobs go on.
  onError?: (err: Error) => void
}

const LOOK_EVERY_MS = 250
// For what a run does beside waiting for its agent: the rules, the memory and
// the drafts before it, and what it writes after it.
const STOP_SLACK_MS = 5 * 60_000
const KILL_AFTER_MS = 5000
const UNREADABLE_MS = 7000
const PRUNE_AFTER_MS = 14 * 24 * 60 * 60_000

// What the command line ends with when a run stopped early.
const EXIT_STOPPED = 3

const EVENTS_FILE = 'events.ndjson'
const CONTROL_FILE = 'control'
const JOB_FILE = 'job.json'
// The whole name, so nothing else that is in the folder is ever removed.
const JOB_ID = /^[0-9a-f]{16}$/

/** How to run this polyglots again: bin.js when built, bin.ts through tsx from source. */
export function cliLaunch(here = fileURLToPath(import.meta.url)): { command: string; args: string[] } {
  const isTs = here.endsWith('.ts')
  const entry = resolve(dirname(here), '..', isTs ? 'bin.ts' : 'bin.js')
  if (!isTs) return { command: process.execPath, args: [entry] }
  return { command: process.execPath, args: [createRequire(import.meta.url).resolve('tsx/cli'), entry] }
}

type EndState = 'done' | 'stopped' | 'failed' | 'lost'

// job.json. The state of a job that goes on is not in it, since the events and
// the process are what tells. How a job ended is: it cannot change any more,
// and reading two weeks of events files to work it out again would hold up
// every start of the server.
interface SavedJob extends Omit<JobInfo, 'state' | 'files'> {
  ended?: EndState
  files?: string[]
  writes?: string[]
  // Set before this manager ends the process itself. Without it the job would
  // look like one that crashed.
  forced?: true
}

interface Job {
  saved: SavedJob
  /** Whether it works on this file or will write it. */
  holds: (file: string) => boolean
  // The process that was started. The one that writes the events can be a child
  // of it, as with tsx, and saved.pid is that one once it has said so.
  launchedPid: number
  log: EventLog
  hasBegun: boolean
  paused: boolean
  stopping: boolean
  // The batch stopped itself because the agent refused to work.
  refused: boolean
  // It gave up by itself after several failed batches in a row, or one of its
  // files did, after which the others went on.
  gaveUp?: 'whole' | 'file'
  // Something of the job was gone through to its end.
  hasResult: boolean
  // Something of it was not, because the run was stopped: what a run that gave
  // up has left is not counted here.
  hasRest: boolean
  errored: boolean
  // What the last error said, for when the job ends as failed. Of a batch that
  // stopped itself it is the one before that: why the agent refused, and not
  // what became of the files after it.
  complaint?: string | undefined
  // The agent that the run asks, as its `run` event names it.
  provider?: string
  // Set once the job was told to stop. The wait is counted in looks and not
  // read from a clock: the time a computer sleeps is no time the run had, and
  // node's clocks, the monotonic one included, go on in it.
  stop?: { word: 'stop' | 'end'; looks: number; isWritten: boolean }
  signalled: boolean
  // Set while the process, the one with this number, is gone and its events
  // cannot be read: since when, on the monotonic clock, and the time to give
  // as the end.
  missing?: { pid: number; since: number; at: number }
  // The state the onChange listeners know.
  told?: JobState
  lastError?: string
}

export function createJobManager(opts: JobManagerOptions): JobManager {
  const dir = resolve(opts.dir)
  const launch = opts.launch ?? cliLaunch()
  const killAfterMs = opts.killAfterMs ?? KILL_AFTER_MS
  const unreadableMs = opts.unreadableMs ?? UNREADABLE_MS
  const pruneAfterMs = opts.pruneAfterMs ?? PRUNE_AFTER_MS
  const onError = opts.onError ?? (() => {})

  const jobs = new Map<string, Job>()
  const listeners = new Set<(id: string, e: JobEvent) => void>()
  const changeListeners = new Set<(info: JobInfo) => void>()
  let startsJobs = true
  let closed = false
  let timer: NodeJS.Timeout | undefined

  const folderOf = (id: string): string => join(dir, id)

  function newJob(saved: SavedJob): Job {
    return {
      saved,
      holds: heldBy([...(saved.files ?? []), ...(saved.writes ?? [])]),
      launchedPid: saved.pid,
      log: createEventLog(join(folderOf(saved.id), EVENTS_FILE), onError),
      hasBegun: false,
      paused: false,
      stopping: false,
      refused: false,
      hasResult: false,
      hasRest: false,
      errored: false,
      signalled: false,
    }
  }

  function save(saved: SavedJob): void {
    const file = join(folderOf(saved.id), JOB_FILE)
    // By a rename, so a server that starts just now never reads half of it.
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`
    writeFileSync(tmp, JSON.stringify(saved), { mode: 0o600 })
    renameSync(tmp, file)
  }

  // For a job that goes on, where a full disk must not end the following.
  function trySave(job: Job): void {
    try {
      save(job.saved)
    } catch (err) {
      report(job, err)
    }
  }

  // Once for each new trouble: a file that cannot be read would otherwise say
  // so four times a second.
  function report(job: Job, err: unknown): void {
    const error = asError(err)
    if (job.lastError === error.message) return
    job.lastError = error.message
    onError(error)
  }

  function stateOf(job: Job): JobState {
    if (job.saved.ended !== undefined) return job.saved.ended
    // From the moment it was asked: a stop is not taken back, and the run may
    // be minutes from reading the word.
    if (job.stopping || job.stop !== undefined) return 'stopping'
    return job.paused ? 'paused' : 'running'
  }

  function infoOf(job: Job): JobInfo {
    const { id, kind, title, startedAt, endedAt, reason, pid, runIds } = job.saved
    return {
      id, kind, title, state: stateOf(job), startedAt, pid, runIds: [...runIds],
      ...(endedAt === undefined ? {} : { endedAt }),
      ...(reason === undefined ? {} : { reason }),
    }
  }

  function tellChange(job: Job): void {
    const state = stateOf(job)
    if (job.told === state) return
    job.told = state
    // Built for each: a listener can change the job again, and the ones after
    // it must not hear the older state last.
    tell(changeListeners, (listener) => listener(infoOf(job)))
  }

  // One listener's fault is not the others', nor the job's.
  function tell<T>(all: Set<T>, call: (listener: T) => void): void {
    for (const listener of all) {
      try {
        call(listener)
      } catch (err) {
        onError(asError(err))
      }
    }
  }

  // forGood: whether the next server may take it as settled.
  function finish(job: Job, ended: EndState, at: number, forGood = true): void {
    job.saved.ended = ended
    job.saved.endedAt = at
    // Kept with the job: a list of runs shows it, and reading the events of
    // each run that failed would take longer than all the rest of the list.
    if (ended === 'failed' && job.complaint !== undefined) job.saved.reason = job.complaint
    if (forGood) trySave(job)
    job.log.release()
    tellChange(job)
  }

  // Masked before it is cut, and before it is saved: a list of runs shows it,
  // and the half of a key that a cut leaves is not known for one any more.
  const complaintIn = (job: Job, message: string): string | undefined => reasonIn(textForPage(job.saved.files)(message))

  /** What an event says about the job. Everything else in it is for the page. */
  function apply(job: Job, event: JobEvent['event']): void {
    switch (event.type) {
      case 'job':
        job.hasBegun = true
        if (isPid(event.pid)) job.saved.pid = event.pid
        return
      case 'run':
        if (typeof event.id === 'number' && !job.saved.runIds.includes(event.id)) job.saved.runIds.push(event.id)
        if (typeof event.provider === 'string') job.provider = event.provider
        return
      case 'batch-phase':
        // The next of the long calls of one batch of a translate, which can
        // have a draft and two reviews. Each has the whole wait: the run was
        // alive a moment ago, and what it waits for now is new.
        if (job.stop && !job.signalled) job.stop.looks = 0
        return
      case 'paused':
        job.paused = true
        return
      case 'resumed':
        job.paused = false
        return
      case 'stopping':
        // The run ends in a moment, or it is one file of several and the
        // others go on: the job is not stopping either way.
        if (event.cause === 'failed') {
          job.gaveUp = event.item === undefined ? 'whole' : 'file'
          if (typeof event.message === 'string' && !job.refused) job.complaint = complaintIn(job, event.message) ?? job.complaint
          return
        }
        job.stopping = true
        if (event.cause === 'refused') job.refused = true
        return
      case 'error':
        job.errored = true
        if (typeof event.message === 'string' && !job.refused) job.complaint = complaintIn(job, event.message) ?? job.complaint
        return
      case 'done': {
        // Not the end: a run over several files has one for each.
        // Told apart by the summary and not by the kind of the job, since a
        // fetch does either (as in src/commands/fetch-report.ts). `pending` is
        // what a review left, but all that a translate set out to do.
        const summary = event.summary as { reviewed?: unknown; stopped?: unknown; pending?: unknown; failed?: unknown } | null | undefined
        if (typeof summary !== 'object' || summary === null) return
        job.hasResult = true
        if (summary.failed !== undefined) return
        if ('reviewed' in summary ? Number(summary.pending) > 0 : summary.stopped) job.hasRest = true
        return
      }
      case 'item-end':
        job.hasResult = true
        if ((event.outcome as { state?: unknown } | null | undefined)?.state === 'stopped') job.hasRest = true
        return
      case 'batch-end':
        // A project that a fetch never came to is only in here.
        if (Number((event.tally as { stopped?: unknown } | null | undefined)?.stopped) > 0) job.hasRest = true
        return
      case 'exit':
        finish(job, endOf(job, event.code), event.t)
    }
  }

  /** How a job ended that has said so itself. The code alone does not tell: a stopped review ends with 0. */
  function endOf(job: Job, code: unknown): EndState {
    // Nobody asked for that stop, and there is something for the person to do.
    if (job.refused) return 'failed'
    // A stop of the person's that the run has heard counts for more than one
    // file that gave up before it, when others are left. One that it had not
    // heard has stopped nothing: the run ended by itself, and jobs.db says so.
    if (job.gaveUp !== undefined) return job.stopping && job.hasRest ? 'stopped' : 'failed'
    if (job.hasRest) return 'stopped'
    // A stop that came in the last batch has stopped nothing. A translate of
    // several files says only by its code that it left some out.
    if (job.stopping && (!job.hasResult || code === EXIT_STOPPED)) return 'stopped'
    return job.errored || code !== 0 ? 'failed' : 'done'
  }

  /** Whether the file could be read. A process is looked after either way. */
  function read(job: Job): boolean {
    try {
      job.log.scan((e) => {
        if (job.saved.ended === undefined) apply(job, e.event)
        tellChange(job)
        tell(listeners, (listener) => listener(job.saved.id, e))
      })
      return true
    } catch (err) {
      report(job, err)
      return false
    }
  }

  // goneAt: when the process ended, for one that nobody saw end.
  function look(job: Job, isThere: (job: Job) => boolean, goneAt: () => number): void {
    read(job)
    if (job.saved.ended !== undefined) return
    const { pid } = job.saved
    // Not asked again about one that was gone: another process can have been
    // given its number since.
    if (job.missing?.pid === pid || !isThere(job)) gone(job, pid, goneAt)
    else if (job.stop !== undefined) {
      if (!job.stop.isWritten) writeStop(job, job.stop)
      job.stop.looks += 1
      // The first look comes at any moment after the word, so it is no time yet.
      if ((job.stop.looks - 1) * LOOK_EVERY_MS >= graceOf(job, job.stop)) force(job, job.stop)
    }
  }

  /** How long the job is still left alone, from the stop or from the last signal. */
  function graceOf(job: Job, stop: NonNullable<Job['stop']>): number {
    if (job.signalled) return killAfterMs
    if (job.saved.forced || stop.word === 'end') return 0
    return opts.stopGraceMs ?? batchTimeLimitMs(job.provider) + STOP_SLACK_MS
  }

  // Never throws: the person has asked for the end of something that costs
  // money, and a full disk must not keep it going.
  function writeStop(job: Job, stop: NonNullable<Job['stop']>): void {
    try {
      writeWord(job, stop.word)
      stop.isWritten = true
    } catch (err) {
      report(job, err)
    }
  }

  const writeWord = (job: Job, word: ControlRequest['word']): void =>
    writeFileSync(join(folderOf(job.saved.id), CONTROL_FILE), word, { mode: 0o600 })

  /** Ends a job whose process, the one with this number, was not found. */
  function gone(job: Job, pid: number, goneAt: () => number): void {
    // Once more: it can have written its last lines after the last look.
    const readable = read(job)
    // Or its first, which name another process. That one is asked next time.
    if (job.saved.ended !== undefined || job.saved.pid !== pid) return
    if (job.saved.forced) {
      recordStop(job)
      // One that had given up is no less a failure for not being waited for,
      // and only a failure is shown with its reason.
      finish(job, job.refused || job.gaveUp === 'whole' ? 'failed' : 'stopped', goneAt())
    }
    else if (!readable) {
      // Its last words may be in the file. A read can fail for a moment, so
      // the job stays open for some more looks. After them it is shown as
      // lost, but not for good, and the next server looks again.
      if (job.missing?.pid !== pid) job.missing = { pid, since: performance.now(), at: goneAt() }
      if (performance.now() - job.missing.since >= unreadableMs) finish(job, 'lost', job.missing.at, false)
    } else finish(job, job.hasBegun ? 'lost' : 'failed', job.missing?.pid === pid ? job.missing.at : goneAt())
  }

  /** Writes into jobs.db that the runs of a job that was ended by force were stopped. */
  function recordStop(job: Job): void {
    const { pid, runIds } = job.saved
    // With no file there is nothing to correct, and opening one makes it.
    if (runIds.length === 0 || !existsSync(jobsDbFile())) return
    try {
      const db = openJobsDb()
      try {
        stopRunsOf(db, pid, runIds)
      } finally {
        db.close()
      }
    } catch (err) {
      report(job, err)
    }
  }

  /** Ends the process of a run that did not obey a stop, or was not to be waited for. */
  function force(job: Job, stop: NonNullable<Job['stop']>): void {
    // It can have obeyed since the last look.
    read(job)
    if (job.saved.ended !== undefined) return
    const { pid } = job.saved
    // The number is about to get a signal, so who has it is asked once more.
    if (!isOurs(job)) return gone(job, pid, Date.now)
    if (!job.saved.forced) {
      job.saved.forced = true
      trySave(job)
    }
    const isFirst = !job.signalled
    job.signalled = true
    stop.looks = 0
    if (process.platform === 'win32') return killTree(pid)
    // The command line answers this one by recording the stop and ending the
    // agents it started (src/jobs/stop-on-signal.ts).
    if (isFirst) return kill(pid, 'SIGTERM')
    // Nothing answers SIGKILL, so the agents go with it. A detached process
    // leads a group, which is there as long as this one of its members is.
    if (isPid(job.launchedPid)) kill(-job.launchedPid, 'SIGKILL')
    kill(pid, 'SIGKILL')
  }

  const going = (): Job[] => [...jobs.values()].filter((job) => job.saved.ended === undefined)

  // By asking and not by fs.watch, which says nothing on some folders and
  // nothing anywhere about a process that is gone. Asking is one stat and one
  // kill(0) for each job that goes on.
  function follow(): void {
    if (closed || timer !== undefined || going().length === 0) return
    timer = setInterval(() => {
      for (const job of going()) {
        look(job, (j) => isAlive(j.saved.pid), Date.now)
        // A listener can have closed the manager.
        if (closed) return
      }
      if (going().length === 0) {
        clearInterval(timer)
        timer = undefined
      }
    }, LOOK_EVERY_MS)
    // The server's port keeps the process, not the jobs, which need nobody.
    timer.unref()
  }

  /** Takes up a job that an earlier server started. */
  function takeUp(id: string): void {
    const saved = parseSaved(readFileSync(join(folderOf(id), JOB_FILE), 'utf8'), id)
    const job = newJob(saved)
    jobs.set(id, job)
    if (saved.ended !== undefined) return
    try {
      const word = readFileSync(join(folderOf(id), CONTROL_FILE), 'utf8').trim()
      // The whole wait once more. Nothing tells how much of the time since
      // then the computer was asleep, and who will not wait can end the run.
      if (word === 'stop' || word === 'end') job.stop = { word, looks: 0, isWritten: true }
    } catch {
      // Nobody has told it anything yet.
    }
    // The server ended before the process did.
    if (saved.forced) job.stop ??= { word: 'end', looks: 0, isWritten: true }
    // Only here is there a doubt about whose number it is. Afterwards the
    // process is seen four times a second, and a number is not given again
    // in that time.
    look(job, isOurs, () => job.log.modifiedAt() ?? saved.startedAt)
    // What the page asks for first, so a later change is one from here.
    job.told = stateOf(job)
  }

  /** Takes up what is in the folder, and removes what ended long ago. */
  function readFolder(): void {
    let ids: string[]
    try {
      ids = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && JOB_ID.test(entry.name)).map((entry) => entry.name)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') onError(asError(err))
      return
    }
    const oldest = Date.now() - pruneAfterMs
    for (const id of ids) {
      let endedAt: number | undefined
      try {
        takeUp(id)
        endedAt = jobs.get(id)!.saved.endedAt
      } catch (err) {
        onError(new Error(`Could not read the job in ${folderOf(id)}: ${asError(err).message}`))
        // No server can follow it, so it only has to be old.
        endedAt = statSync(folderOf(id), { throwIfNoEntry: false })?.mtimeMs
      }
      if (endedAt === undefined || endedAt >= oldest) continue
      jobs.delete(id)
      try {
        rmSync(folderOf(id), { recursive: true, force: true })
      } catch (err) {
        onError(asError(err))
      }
    }
  }

  function jobOf(id: string): Job {
    const job = jobs.get(id)
    if (job === undefined) throw new Error(`No such job: ${id}`)
    return job
  }

  readFolder()
  follow()

  return {
    start(kind, args, title, { files = [], writes = [], cwd } = {}) {
      if (!startsJobs) throw new JobsClosedError()
      const id = randomBytes(8).toString('hex')
      const folder = folderOf(id)
      // The events hold the person's translations, so only they may read them.
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      const job = newJob({ id, kind, title, startedAt: Date.now(), pid: 0, runIds: [], files, writes })
      try {
        // Before the process: a disk that is full is found out while nothing
        // is paid for, and a server that dies right after the start leaves a
        // job the next one can follow, by the pid in its events.
        save(job.saved)
        const child = spawn(
          launch.command,
          // The `=file` form only. The value of --json-events is optional, so
          // a bare one could take an argument for its file or be taken for one.
          [...launch.args, kind, ...args, `--json-events=${join(folder, EVENTS_FILE)}`, `--control-file=${join(folder, CONTROL_FILE)}`],
          { detached: true, stdio: 'ignore', windowsHide: true, ...(cwd === undefined ? {} : { cwd }) },
        )
        // It is told a moment later why there is no pid, and unheard it would
        // end the server.
        child.on('error', () => {})
        if (child.pid === undefined) throw new Error(`Could not start ${launch.command}.`)
        child.unref()
        job.saved.pid = job.launchedPid = child.pid
      } catch (err) {
        rmSync(folder, { recursive: true, force: true })
        throw err
      }
      trySave(job)
      jobs.set(id, job)
      follow()
      tellChange(job)
      return infoOf(job)
    },

    holderOf(file) {
      const holder = going().find((job) => job.holds(file))
      return holder && infoOf(holder)
    },

    pathsOf: (id) => [...(jobs.get(id)?.saved.files ?? [])],

    list: () => [...jobs.values()].map(infoOf).sort((a, b) => b.startedAt - a.startedAt),

    events(id, after = -1, limit = Infinity) {
      const job = jobOf(id)
      // Of a job that had ended before this server, nothing is read until
      // somebody opens it.
      if (job.saved.ended !== undefined && !job.log.wasRead()) {
        job.log.scan(() => {})
        job.log.release()
      }
      return job.log.after(after, limit)
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },

    onChange(listener) {
      changeListeners.add(listener)
      return () => void changeListeners.delete(listener)
    },

    control(id, word) {
      const job = jobOf(id)
      if (job.saved.ended !== undefined) return
      // The run looks at the file once a second and sees only the last word,
      // so a pause written after a stop would undo it.
      if (job.stop !== undefined && (word !== 'end' || job.stop.word === 'end')) return
      if (word === 'pause' || word === 'resume') writeWord(job, word)
      else {
        // Before it is written, which can fail.
        job.stop = { word, looks: 0, isWritten: false }
        writeStop(job, job.stop)
      }
      tellChange(job)
    },

    running: () => going().length,

    closing() {
      startsJobs = false
    },

    close() {
      startsJobs = false
      closed = true
      clearInterval(timer)
      timer = undefined
      listeners.clear()
      changeListeners.clear()
    },
  }
}

/**
 * A path to compare with another. Without its case, and with one way to write
 * an accent: on the usual disk of a Mac or of Windows, A-tr.po and a-tr.po are
 * one file, and so is what a review writes for either. On every disk, as in
 * refuseSharedOutputs in cli.ts: where they are two files it costs a wait, and
 * a miss costs a review.
 */
const fileKey = (path: string): string => path.normalize('NFC').toLowerCase()

/** A path as it is compared. Only the name of a file is ever a pattern: a folder can have a `*` in its own, and stands for nothing but itself. */
interface Compared {
  key: string
  folder: string
  name: string
  isPattern: boolean
}

function comparedOf(path: string): Compared {
  const key = fileKey(path)
  const name = basename(key)
  return { key, folder: dirname(key), name, isPattern: name.includes('*') }
}

/** Whether the first, with one `*` in its name, stands for the other. */
function covers(pattern: Compared, { folder, name }: Compared): boolean {
  const [before, after, ...more] = pattern.name.split('*')
  if (before === undefined || after === undefined || more.length > 0) return false
  return folder === pattern.folder && name.length > before.length + after.length && name.startsWith(before) && name.endsWith(after)
}

/**
 * Asks of a file whether it can be one of these. Either can have a `*` for a
 * part of its name: a fetch of a release of WordPress writes a file for each of
 * its parts, and learns their names from WordPress.org after it has started. No
 * run gets a file with such a name to work on, so none is taken for a pattern.
 *
 * A function that is made once for a job, and not a comparison of two paths: a
 * fetch of a hundred projects holds over a thousand names and asks for as many,
 * and to compare each with each kept the server from everything else for more
 * than a second. Only the patterns, which are few, are gone through.
 */
export function heldBy(paths: ReadonlyArray<string>): (file: string) => boolean {
  const held = paths.map(comparedOf)
  const keys = new Set(held.map(({ key }) => key))
  const patterns = held.filter(({ isPattern }) => isPattern)
  return (path) => {
    const file = comparedOf(path)
    return keys.has(file.key) || patterns.some((pattern) => covers(pattern, file)) || (file.isPattern && held.some((one) => covers(file, one)))
  }
}

const asError = (err: unknown): Error => (err instanceof Error ? err : new Error(String(err)))

// 0 and 1 would be no job, and to kill() they are not one process: 0 is our
// own group, and -1 everything this person runs.
const isPid = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 1

function parseSaved(text: string, id: string): SavedJob {
  const saved = JSON.parse(text) as Partial<SavedJob> | null
  const whole =
    saved?.id === id &&
    typeof saved.kind === 'string' &&
    typeof saved.title === 'string' &&
    typeof saved.startedAt === 'number' &&
    typeof saved.pid === 'number' &&
    Array.isArray(saved.runIds)
  if (!whole) throw new Error(`${JOB_FILE} is not a job`)
  return saved as SavedJob
}

function kill(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  } catch {
    // Gone between the look and the signal; the next look says so.
  }
}

// EPERM is a process of another user, so not a job: those are all ours.
function isAlive(pid: number): boolean {
  if (!isPid(pid)) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Whether the process with the job's number is the job, and not a later one
 * that was given the same number. Its command line tells, which names the
 * job's own folder. Only where that cannot be read does the clock have a say:
 * nothing from before the computer started is the job. The clock and the time
 * since the start drift apart, so it must never overrule a command line, or a
 * paid run would go on with nobody able to stop it.
 */
function isOurs(job: Job): boolean {
  const { pid, id, startedAt } = job.saved
  if (!isAlive(pid)) return false
  return namesJob(pid, id) ?? isSinceBoot(startedAt)
}

/** Whether the command line of the process holds the job's id, or undefined when it cannot be read. */
function namesJob(pid: number, id: string): boolean | undefined {
  const ask = (command: string, args: string[]): string | undefined => {
    const { status, stdout } = spawnSync(command, args, { encoding: 'utf8', timeout: 10_000, windowsHide: true })
    return status === 0 && stdout.trim() !== '' ? stdout.trim() : undefined
  }
  if (process.platform !== 'win32') return ask('ps', ['-ww', '-o', 'args=', '-p', String(pid)])?.includes(id)
  // Compared in there and answered in a word: PowerShell breaks a long line
  // at the width of a console, and the break can fall inside the id.
  const line = `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`
  const answer = ask('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$line = ${line}; if ($line) { if ($line -like '*${id}*') { 'yes' } else { 'no' } }`])
  return answer === 'yes' ? true : answer === 'no' ? false : undefined
}

// --- The events file ---------------------------------------------------

// A long run writes tens of megabytes, and a page asks for what it missed
// after each lost connection. So the events are not kept: in memory are the
// last ones of a job that goes on, up to KEEP_BYTES of their lines, which is
// what nearly every call wants. For older ones there is a mark at every
// MARK_EVERY bytes of the file, a number and an offset, and a call reads the
// file from the mark before the event it asks for. Only a call for all of
// them reads all of it. An ended job keeps its marks alone.
const KEEP_BYTES = 1024 * 1024
const MARK_EVERY = 64 * 1024
const CHUNK = 256 * 1024

interface EventLog {
  /** Reads the lines that are new and whole, and gives the events in them. */
  scan(deliver: (e: JobEvent) => void): void
  /** The events after this number, of those that scan has given, up to the limit. */
  after(seq: number, limit: number): JobEvent[]
  /** Lets the events in memory go. They are still in the file. */
  release(): void
  wasRead(): boolean
  modifiedAt(): number | undefined
}

function createEventLog(path: string, onError: (err: Error) => void): EventLog {
  // Where the next line begins, and its number.
  let end = 0
  let lines = 0
  let read = false
  const marks = [{ seq: 0, at: 0 }]
  let recent: Array<{ e: JobEvent; bytes: number }> = []
  let recentBytes = 0
  // The last event that is no longer in memory.
  let dropped = -1

  return {
    scan(deliver) {
      read = true
      const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0
      if (size <= end) return
      // What follows the last line end stays unread: the run is in the middle
      // of writing it, and it is read again from its start the next time.
      eachLine(path, end, size, (text, at, next) => {
        const seq = lines
        if (at - marks.at(-1)!.at >= MARK_EVERY) marks.push({ seq, at })
        lines += 1
        end = next
        // Empty where a write had failed: src/cli/json-events.ts.
        if (text === '') return true
        const event = parseEvent(text)
        if (event === undefined) {
          onError(new Error(`Line ${seq + 1} of ${path} is not an event.`))
          return true
        }
        const e = { seq, event }
        const bytes = next - at
        recent.push({ e, bytes })
        recentBytes += bytes
        // The last one stays however long it is.
        while (recentBytes > KEEP_BYTES && recent.length > 1) {
          const old = recent.shift()!
          recentBytes -= old.bytes
          dropped = old.e.seq
        }
        deliver(e)
        return true
      })
    },

    after(seq, limit) {
      if (seq >= dropped) return recent.filter(({ e }) => e.seq > seq).slice(0, limit).map(({ e }) => e)
      let from = marks[0]!
      for (const mark of marks) if (mark.seq <= seq + 1) from = mark
      const found: JobEvent[] = []
      let at = from.seq
      // Up to `end` and not to the end of the file, where there can be events
      // that nobody has been told yet.
      eachLine(path, from.at, end, (text) => {
        const number = at++
        if (number <= seq) return true
        const event = parseEvent(text)
        if (event !== undefined) found.push({ seq: number, event })
        return found.length < limit
      })
      return found
    },

    release() {
      recent = []
      recentBytes = 0
      dropped = lines - 1
    },

    wasRead: () => read,
    modifiedAt: () => statSync(path, { throwIfNoEntry: false })?.mtimeMs,
  }
}

function parseEvent(text: string): JobEvent['event'] | undefined {
  try {
    const event = JSON.parse(text) as JobEvent['event'] | null
    return typeof event?.type === 'string' && typeof event.t === 'number' ? event : undefined
  } catch {
    return undefined
  }
}

/** Every whole line between the two offsets, with where it and the next one begin, for as long as take says to go on. */
function eachLine(path: string, from: number, to: number, take: (text: string, at: number, next: number) => boolean): void {
  const fd = openSync(path, 'r')
  try {
    let lineAt = from
    // Bytes and not text, because a chunk can end inside a letter.
    let rest: Buffer = Buffer.alloc(0)
    let at = from
    while (at < to) {
      const chunk = Buffer.allocUnsafe(Math.min(CHUNK, to - at))
      const got = readSync(fd, chunk, 0, chunk.length, at)
      if (got === 0) break
      at += got
      rest = Buffer.concat([rest, chunk.subarray(0, got)])
      let begin = 0
      for (let stop = rest.indexOf(10); stop !== -1; stop = rest.indexOf(10, begin)) {
        const next = lineAt + (stop + 1 - begin)
        if (!take(rest.toString('utf8', begin, stop), lineAt, next)) return
        lineAt = next
        begin = stop + 1
      }
      rest = rest.subarray(begin)
    }
  } finally {
    closeSync(fd)
  }
}
