import type Database from 'better-sqlite3'
import { ProviderRefusal, type ProviderCheck } from '../agent/agy-check.js'
import { openJobsDb } from '../jobs/db.js'
import { createRunControl, type RunControl } from '../run-control.js'
import { openDb } from '../storage/index.js'
import type { Locale, ReviewEvent, ReviewSummary, Secrets } from '../types.js'
import { endOfJob, type BatchSummary, type ProjectEnd } from './fetch-report.js'
import type { ReviewOptions } from './review.js'
import type { TranslateEvent, TranslateOptions, TranslateSummary } from './translate.js'

/**
 * The most jobs a batch runs at once.
 *
 * Five parallel reviews have been run by hand without trouble. Eight leaves
 * room above that while staying well under the point where provider rate
 * limits, not this machine, decide how fast a batch goes, and where one
 * failure turns into eight retries at the same moment.
 */
export const MAX_PARALLEL = 8

export type ProjectOutcome<T> =
  | { file: string; state: 'done'; summary: T }
  | { file: string; state: 'failed'; reason: string }
  // reason is set only on the file a provider refusal stopped, so the one
  // line that says why can be told from the files that simply never started.
  | { file: string; state: 'stopped'; reason?: string }

/** How a file ended, in the word its line has. A run that gave up by itself returns its summary as a finished one does, and is a failure all the same. */
export const endStateOf = (outcome: ProjectOutcome<BatchSummary>): ProjectOutcome<BatchSummary>['state'] =>
  outcome.state === 'done' && outcome.summary.failed !== undefined ? 'failed' : outcome.state

export type ProjectEvent<T> =
  | { type: 'project-start'; file: string }
  | { type: 'project-end'; outcome: ProjectOutcome<T> }

/**
 * Runs one job per file, at most `parallel` at a time, and reports how each
 * one ended.
 *
 * One failure never stops the batch. A batch of thirty projects is started and
 * left alone, and finding out at the end that the second one hit a parse error
 * and the other twenty-eight never ran would cost an evening. The failure is
 * reported in its place and the rest carry on.
 *
 * Every job is handed the same control, so one key stops or pauses the whole
 * batch. The pool also waits at that control before starting each job: running
 * jobs stop or park at their own batch boundary, and the pool must not start a
 * fresh one behind them. Jobs that never started when a stop arrived are
 * reported as stopped, not failed, since stopping part way is ordinary use and
 * their work is still to do.
 *
 * The one exception to carrying on is a provider refusal. Signed out or out
 * of quota is a fact about the account, not the file, so every file still
 * queued would meet it in turn: N copies of one refusal and a tally of N
 * failures for something that is not a fault of any run. The first refusal
 * stops the shared control instead, and the refused file ends stopped with
 * the refusal as its reason, as its run row already does. Files running beside
 * it await the same check and stop the same way.
 *
 * Outcomes come back in input order rather than finish order, so the table the
 * person reads lines up with the list they pasted.
 */
export async function runProjects<T>(
  files: string[],
  opts: {
    parallel: number
    run: (file: string, control: RunControl) => Promise<T>
    control?: RunControl
    onEvent?: (e: ProjectEvent<T>) => void
  },
): Promise<ProjectOutcome<T>[]> {
  const control = opts.control ?? createRunControl()
  const width = Math.min(MAX_PARALLEL, Math.max(1, Math.floor(opts.parallel) || 1))
  const outcomes: ProjectOutcome<T>[] = new Array(files.length)
  let next = 0

  // A throw from the caller's handler is the caller's fault, not a job's, so
  // it ends the batch rather than any one file. It cannot end it at once:
  // jobs running beside the one whose event threw still hold the databases
  // withSharedDbs closes when this returns, and a rejection from Promise.all
  // would return while they write. So the first throw is kept, the batch is
  // stopped so that nothing new starts, and it is thrown once every worker
  // has finished. Later throws, from the ends of the jobs that were still
  // running, are dropped: the first is the one that says what broke.
  let handlerError: { err: unknown } | undefined
  const emit = (e: ProjectEvent<T>) => {
    try {
      opts.onEvent?.(e)
    } catch (err) {
      if (handlerError === undefined) handlerError = { err }
      // The stop runs the control's listeners, which are the caller's too,
      // and one that throws must not take this worker down with it.
      try {
        control.stop()
      } catch {
        // the first throw is already kept
      }
    }
  }

  const end = (i: number, outcome: ProjectOutcome<T>) => {
    outcomes[i] = outcome
    emit({ type: 'project-end', outcome })
  }

  const worker = async () => {
    while (next < files.length) {
      // Claimed before the gate so two workers never take the same file while
      // both are parked on a pause.
      const i = next++
      const file = files[i]!
      if ((await control.gate()) === 'stop') {
        end(i, { file, state: 'stopped' })
        continue
      }
      emit({ type: 'project-start', file })
      let summary: T
      try {
        summary = await opts.run(file, control)
      } catch (err) {
        if (err instanceof ProviderRefusal) {
          // Ended before the stop, so the refusal is reported ahead of the
          // stopping notice that a stop prints.
          end(i, { file, state: 'stopped', reason: err.message })
          control.stop()
          continue
        }
        end(i, { file, state: 'failed', reason: err instanceof Error ? err.message : String(err) })
        continue
      }
      // Outside the try: the catch is for the job's own failure. A throw
      // from the caller's handler here used to land in it and relabel a
      // finished, paid-for file as failed. end keeps such a throw for the
      // caller instead, as described where emit is defined.
      end(i, { file, state: 'done', summary })
    }
  }

  // allSettled, not all: the workers catch everything but a fault in this
  // loop, and even that must not return while another worker's job runs.
  // A worker that rejects stops the batch first, or the others would go on
  // to start every file still queued before the rejection came back.
  const stopping = (err: unknown): never => {
    try {
      control.stop()
    } catch {
      // the rejection is what goes back
    }
    throw err
  }
  const settled = await Promise.allSettled(Array.from({ length: Math.min(width, files.length) }, () => worker().catch(stopping)))
  if (handlerError !== undefined) throw handlerError.err
  for (const r of settled) if (r.status === 'rejected') throw r.reason
  return outcomes
}

/**
 * Opens both databases once for a batch and closes them when it settles.
 *
 * Every job in a batch gets these same handles. Each opening its own would put
 * several connections on one WAL file from one process for no gain, and since
 * better-sqlite3 is synchronous, jobs sharing a handle cannot interleave a
 * write. The CLI and the menu both run batches, so both open them here.
 */
export async function withSharedDbs<T>(
  fn: (dbs: { db: Database.Database; jobsDb: Database.Database }) => Promise<T>,
): Promise<T> {
  const db = openDb()
  try {
    const jobsDb = openJobsDb()
    try {
      return await fn({ db, jobsDb })
    } finally {
      jobsDb.close()
    }
  } finally {
    db.close()
  }
}

/**
 * One line of a batch: what the person recognises it by, and the file it runs.
 *
 * Fetch's lines are the slugs or URLs that were pasted, a local batch's are
 * the paths that were marked. The two differ for fetch, where the file is a
 * download nobody named, and the tables are read by the input.
 */
export interface BatchItem {
  input: string
  file: string
}

export type BatchItemEvent =
  | { type: 'start'; item: BatchItem }
  | { type: 'end'; item: BatchItem; outcome: ProjectOutcome<BatchSummary> }

export interface FileBatchJobs {
  reviewFile: (opts: ReviewOptions) => Promise<ReviewSummary>
  translateFile: (opts: TranslateOptions) => Promise<TranslateSummary>
}

export interface FileBatchOptions {
  review: boolean
  /**
   * The locale each file runs in. A function rather than a value because a
   * batch of local files may mix languages: with no locale typed, each file
   * is read for its own, as a single file is. Fetch has one for the list.
   * A throw here fails that file alone, like any other failure in a batch.
   */
  localeOf: (file: string) => Locale | Promise<Locale>
  parallel: number
  batchSize: number
  fresh?: boolean
  // Review only.
  noAi?: boolean
  // Review only: the strings are approved ones. See ReviewOptions.approved.
  approved?: boolean
  outDir?: string
  // Translate only: always pending mode. A batch re-translating every entry
  // of every file in place is not something to reach by a field on a form.
  draftEngine: TranslateOptions['draftEngine']
  secrets?: Secrets
  bin?: string
  control?: RunControl
  wporgUsername: string
  // Debug mode for every file, already decided from the flag, the variable and
  // config (debugEnabled), and where each run's notices and log warnings go,
  // with the file they are about.
  debug?: boolean
  onWarn?: (line: string, file: string) => void
  // One antigravity check for the whole batch, handed to every file: the
  // files share one provider and one account, and a check per file would
  // spend seconds on the same answer. See ReviewOptions.preflight.
  preflight?: Promise<ProviderCheck | undefined>
  onProgress?: (file: string) => (e: ReviewEvent | TranslateEvent) => void
  onEvent?: (e: BatchItemEvent) => void
  // Told each file's run id as its run starts; see ReviewOptions.onRunStarted.
  onRunStarted?: (runId: number, file: string) => void
}

/**
 * Reviews or translates every item through runProjects and says how each one
 * ended, in the order given.
 *
 * This is the part of a fetch that comes after the downloads, lifted out so a
 * list of local files runs through exactly the same thing. A second runner for
 * local files was the alternative and the one rejected: the pool, the shared
 * handles, the one control for the whole batch and the wording of each ending
 * would have had two copies to drift, and the menu and the command line
 * already showed what that costs.
 */
export async function runFileBatch(items: BatchItem[], jobs: FileBatchJobs, opts: FileBatchOptions): Promise<ProjectEnd[]> {
  if (items.length === 0) return []
  const itemOf = new Map(items.map((item) => [item.file, item]))
  const outcomes = await withSharedDbs(({ db, jobsDb }) =>
    runProjects<BatchSummary>(
      items.map((item) => item.file),
      {
        parallel: opts.parallel,
        ...(opts.control === undefined ? {} : { control: opts.control }),
        run: async (file, control) => {
          const locale = await opts.localeOf(file)
          const onProgress = opts.onProgress?.(file)
          return opts.review
            ? jobs.reviewFile({
                control,
                db,
                jobsDb,
                file,
                locale,
                batchSize: opts.batchSize,
                ...(opts.bin === undefined ? {} : { bin: opts.bin }),
                ...(opts.outDir === undefined ? {} : { outDir: opts.outDir }),
                ...(opts.noAi ? { noAi: true } : {}),
                ...(opts.approved ? { approved: true } : {}),
                ...(opts.fresh ? { fresh: true } : {}),
                ...(opts.debug ? { debug: true } : {}),
                ...(opts.onWarn === undefined ? {} : { onWarn: (line: string) => opts.onWarn?.(line, file) }),
                ...(opts.preflight === undefined ? {} : { preflight: opts.preflight }),
                ...(opts.onRunStarted === undefined ? {} : { onRunStarted: (id: number) => opts.onRunStarted?.(id, file) }),
                ...(onProgress === undefined ? {} : { onProgress }),
              })
            : jobs.translateFile({
                control,
                db,
                jobsDb,
                file,
                locale,
                mode: 'pending',
                draftEngine: opts.draftEngine,
                batchSize: opts.batchSize,
                ...(opts.bin === undefined ? {} : { bin: opts.bin }),
                ...(opts.fresh ? { fresh: true } : {}),
                ...(opts.secrets === undefined ? {} : { secrets: opts.secrets }),
                ...(opts.debug ? { debug: true } : {}),
                ...(opts.onWarn === undefined ? {} : { onWarn: (line: string) => opts.onWarn?.(line, file) }),
                ...(opts.preflight === undefined ? {} : { preflight: opts.preflight }),
                ...(opts.onRunStarted === undefined ? {} : { onRunStarted: (id: number) => opts.onRunStarted?.(id, file) }),
                ...(onProgress === undefined ? {} : { onProgress }),
              })
        },
        onEvent: (e) => {
          if (e.type === 'project-start') opts.onEvent?.({ type: 'start', item: itemOf.get(e.file)! })
          else opts.onEvent?.({ type: 'end', item: itemOf.get(e.outcome.file)!, outcome: e.outcome })
        },
      },
    ),
  )
  return outcomes.map((outcome) => endOfJob(outcome, opts.wporgUsername))
}
