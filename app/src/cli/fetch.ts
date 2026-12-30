import { text } from 'node:stream/consumers'
import { localReviewBatchSize } from '../review/local.js'
import { batchAdvice } from '../agent/providers.js'
import { suggestProjects, type ProjectSearch } from '../commands/project-search.js'
import { fetchOutDir, projectInput, type fetchProjects, type resolveProjects, type Fetched, type Resolution } from '../commands/fetch.js'
import { describeChecked, describeDownload, describeResolution, endOfResolution, waitNotice, type ProjectEnd } from '../commands/fetch-report.js'
import { loadSecrets } from '../config.js'
import { loadLocaleRules } from '../rules/load.js'
import { watchControlFile } from '../run-control-file.js'
import { controlEvent, createRunControl, type RunState } from '../run-control.js'
import type { FoundProject } from '../wporg/directory-search.js'
import { parseProjectLines, type FetchStatus } from '../wporg/projects.js'
import { UsageError, parseDraftEngine, parsePositiveInt, secretForEngine } from './args.js'
import { parseParallel, printBatchEnd, runBatchJobs, startProviderCheck, writeBatchEnd, type BatchCli } from './batch.js'
import { requireLocale } from './locale.js'
import { createFetchProgressReporter, type FetchProgressReporter } from './fetch-progress.js'
import type { ProgressStream } from './progress.js'
import { warnLine } from '../ui/messages.js'
import { displayWidth, table } from '../ui/layout.js'
import type { checkLocalModel } from '../draft/discover.js'
import { localModelId, resolveLocalTarget } from '../draft/local-chat.js'
import { warnAboutLocalModel, warnAboutLocalReview, warnUniversalOnly } from './run-notices.js'

export interface FetchFlags {
  get?: string
  parallel?: string
  outDir?: string
  force?: boolean
  batchSize?: string
  fresh?: boolean
  ai?: boolean
  draftEngine?: string
  locale?: string
  // Commander's --no-readme: true unless it was given.
  readme?: boolean
  controlFile?: string
}

// A project a stop kept from its run, in the words runFileBatch ends one with.
const NOT_STARTED: ProjectEnd = { tally: 'stopped', detail: 'not started' }

export interface FetchCli extends BatchCli {
  // stderr, for the line that names the project being checked or downloaded.
  progress: ProgressStream
  resolveProjects: typeof resolveProjects
  fetchProjects: typeof fetchProjects
  projectSearch: ProjectSearch
  checkLocalModel: typeof checkLocalModel
  // Told the batch size and parallel once both are parsed, for a problem report.
  onReportFacts?: (facts: { batchSize: number; parallel: number }) => void
}

function parseFetchStatus(raw: string | undefined): FetchStatus {
  if (raw === 'waiting' || raw === 'untranslated' || raw === 'approved') return raw
  throw new UsageError(
    raw === undefined
      ? '--get is required: waiting (to review), untranslated (to translate) or approved (to review again)'
      : `--get must be waiting (to review), untranslated (to translate) or approved (to review again), got "${raw}"`,
  )
}

/**
 * `polyglots fetch`: resolve a list of projects, download their waiting,
 * untranslated or approved strings, and review or translate every one.
 *
 * The status decides the action. Waiting strings are somebody's submission and
 * are reviewed, and approved ones are reviewed again (ReviewOptions.approved);
 * untranslated ones are translated. Never both, so a run can never
 * translate over the submissions other contributors are waiting on.
 *
 * Both databases are opened once for the batch and handed to every job. Each
 * job opening its own would put several writers on one WAL file from one
 * process for no gain, and better-sqlite3 is synchronous, so jobs sharing a
 * handle cannot interleave a write.
 *
 * After the downloads it is the same batch a review of several local files
 * runs: runBatchJobs, then printBatchEnd.
 *
 * Under --json-events nothing is printed: each lookup and download is an event
 * as it happens, the batch writes its own, and writeBatchEnd has the end.
 */
export async function runFetch(cli: FetchCli, names: string[], flags: FetchFlags): Promise<number> {
  const status = parseFetchStatus(flags.get)
  const parallel = parseParallel(flags.parallel)
  const config = cli.config()
  const locale = requireLocale(flags.locale, config)
  loadLocaleRules(locale)
  warnUniversalOnly(cli, locale)
  // The experimental local reviewer gets its own small default, as on review
  // and translate; see resolveBatchSize in cli.ts.
  const batchSize =
    flags.batchSize !== undefined
      ? parsePositiveInt('--batch-size', flags.batchSize)
      : config.reviewProvider === 'local'
        ? localReviewBatchSize(config.batchSize)
        : config.batchSize
  cli.onReportFacts?.({ batchSize, parallel })
  const outDir = flags.outDir ?? fetchOutDir(config)
  const review = status !== 'untranslated'

  // A pasted list arrives on stdin; a terminal on stdin means nobody piped one.
  const piped = cli.stdin.isTTY === true ? '' : await text(cli.stdin)
  const refs = parseProjectLines([...names, piped].join('\n'))
  if (refs.length === 0) throw new UsageError('No projects given. Name them as arguments, or pipe a list on stdin.')

  // Checked before any request, so a missing key is not found out after the
  // downloads, as the first job's failure, then again for every other job.
  const draftEngine = parseDraftEngine(flags.draftEngine ?? config.defaultDraftEngine)
  const secrets = review ? {} : loadSecrets()
  if (!review) {
    const secretName = secretForEngine(draftEngine)
    if (secretName && !secrets[secretName]?.trim()) {
      throw new Error(`Draft engine "${draftEngine}" needs ${secretName}. Set it with: polyglots config set-key ${secretName}`)
    }
  } else {
    const advice = batchAdvice(config.reviewProvider, batchSize)
    if (advice) cli.err(warnLine(cli.ui.err, advice))
  }
  // Checked here, as translate and review check them, rather than left to the
  // first batch: by then every export has been downloaded, and with several
  // projects queued the same failure would be met once per project. Warned,
  // never refused, for the reasons given where translate does it in cli.ts.
  const draftTarget = !review && draftEngine === 'local' ? resolveLocalTarget(config) : undefined
  if (draftTarget) await warnAboutLocalModel(cli, draftTarget)
  if (config.reviewProvider === 'local' && !(review && flags.ai === false)) {
    const reviewTarget = resolveLocalTarget(config)
    const same = draftTarget !== undefined && localModelId(draftTarget) === localModelId(reviewTarget)
    await warnAboutLocalReview(cli, reviewTarget, batchSize, locale, same ? 'skip-check' : 'check')
  }

  // Started before the lookups and downloads, which take seconds of their
  // own, so the answer is usually in by the first batch. A review reaches the
  // agent unless it is rules only; a translate does whenever it drafts, since
  // its review pass runs the configured provider, as on the translate command.
  const preflight = startProviderCheck(cli, review ? flags.ai !== false : draftEngine !== 'none')

  const { events } = cli
  const endWith = (rows: Array<{ input: string; end: ProjectEnd }>): number =>
    events
      ? writeBatchEnd(events, rows, config.wporgUsername ?? '')
      : printBatchEnd(cli, rows, 'Fetched', undefined, config.wporgUsername ?? '')
  const reporter = (opening: string, opts: Parameters<typeof createFetchProgressReporter>[1]): FetchProgressReporter | undefined => {
    if (events) return undefined
    cli.err(opening)
    return createFetchProgressReporter(cli.progress, opts, cli.ui.err)
  }
  const noteWait = (to: FetchProgressReporter | undefined) => (ms: number) => (to ? to.note(waitNotice(ms)) : cli.err(waitNotice(ms)))

  // The batch's control, made here rather than by the batch so --control-file
  // is heard from the first lookup. The lookups and downloads of a long list
  // take minutes, and they know a signal and not a control, so a stop cancels
  // them through one. A pause lets them finish and holds the first project.
  const control = createRunControl()
  const leaving = new AbortController()
  const unlessStopped = (err: unknown): undefined => {
    if (!leaving.signal.aborted) throw err
    return undefined
  }
  const untell = control.subscribe((state: RunState) => {
    if (state === 'stopping') leaving.abort()
    if (events) events.write(controlEvent(state))
    else cli.err(state === 'paused' ? 'Pausing before the first project starts.' : state === 'running' ? 'Resumed.' : 'Stopping. No project will start.')
  })
  // After the subscription, so a word already in the file is told too.
  const unwatchFile = flags.controlFile === undefined ? () => {} : watchControlFile(flags.controlFile, control)
  try {
    // Here and not among the refusals above: from now on each project has an
    // end. The inputs are the lines, and a line can bring more than itself.
    events?.write({ type: 'projects', get: status, locale, parallel, inputs: refs.map(projectInput) })
    // What each line ended with, for a stop: resolveProjects gives all or none.
    const checked = new Map<string, Resolution[]>()
    const checking = reporter(`Checking ${refs.length} ${refs.length === 1 ? 'project' : 'projects'} on translate.wordpress.org...`, {
      title: 'Checking projects',
      verb: 'checked',
      total: refs.length,
    })
    const resolutions = await cli
      .resolveProjects(refs, {
        locale,
        status,
        signal: leaving.signal,
        onWait: noteWait(checking),
        onProgress: (e) => {
          events?.write({ type: 'check', ...e })
          if (e.state === 'checking') return checking?.working(e.input)
          checked.set(e.input, e.results)
          checking?.ended(e.input, describeChecked(e.results, status))
        },
        readme: flags.readme !== false,
      })
      .catch(unlessStopped)
      .finally(() => checking?.finish())
    if (resolutions === undefined) {
      return endWith(
        refs.map(projectInput).flatMap((input) => {
          const known = checked.get(input)
          return known === undefined ? [{ input, end: NOT_STARTED }] : known.map((r) => ({ input: r.input, end: endOfResolution(r, status) ?? NOT_STARTED }))
        }),
      )
    }
    const suggested = (await suggestProjects(resolutions, cli.projectSearch, leaving.signal).catch(unlessStopped)) ?? new Map<string, FoundProject[]>()
    if (events) {
      // The check events have how each one resolved, and only this is new.
      for (const [input, projects] of suggested) events.write({ type: 'suggested', input, projects })
    } else {
      const lines = table(
        resolutions.map((r) => [r.input, `${describeResolution(r, status)}${suggested.has(r.input) ? '. Did you mean:' : ''}`]),
        { indent: 2 },
      )
      // Under the description, where the next line's input cannot be taken for one
      // of them.
      const indent = 2 + Math.max(...resolutions.map((r) => displayWidth(r.input))) + 4
      resolutions.forEach((r, i) => {
        cli.out(lines[i]!)
        for (const line of table((suggested.get(r.input) ?? []).map((p) => [p.path, p.name]), { indent })) cli.out(line)
      })
    }

    const ends = new Map<string, ProjectEnd>()
    for (const r of resolutions) {
      const end = endOfResolution(r, status)
      if (end) ends.set(r.input, end)
    }

    const ready = resolutions.filter((r): r is Extract<Resolution, { state: 'ready' }> => r.state === 'ready')
    if (leaving.signal.aborted) for (const r of ready) ends.set(r.input, NOT_STARTED)
    else if (ready.length > 0) {
      const over = new Map<string, Fetched>()
      const downloading = reporter(`Downloading ${ready.length} ${ready.length === 1 ? 'export' : 'exports'} to ${outDir}...`, {
        title: 'Downloading exports',
        verb: 'downloaded',
        total: ready.length,
        keep: true,
      })
      const fetched = await cli
        .fetchProjects(ready, {
          locale,
          status,
          outDir,
          signal: leaving.signal,
          onWait: noteWait(downloading),
          onProgress: (e) => {
            events?.write({ type: 'download', ...e })
            if (e.state === 'downloading') return downloading?.working(e.input)
            over.set(e.input, e.result)
            downloading?.ended(e.input, describeDownload(e.result))
          },
          ...(flags.force ? { force: true } : {}),
        })
        .catch(unlessStopped)
        .finally(() => downloading?.finish())
      const toRun: Array<Extract<Fetched, { file: string }>> = []
      // An export saved before the stop stays on disk, as after a Ctrl+C.
      if (fetched === undefined) for (const r of ready) ends.set(r.input, NOT_STARTED)
      for (const f of fetched ?? [...over.values()].filter((f) => f.state === 'failed')) {
        if (f.state === 'failed') ends.set(f.input, { tally: 'failed', detail: `download failed: ${f.reason}` })
        else toRun.push(f)
      }
      if (toRun.length > 0) {
        // From here the batch tells of the control's changes, in its own words.
        untell()
        // The two fields of an item and no more: events carry it as it is, and
        // a download's own state in it would read as the state of the run.
        const results = await runBatchJobs(cli, toRun.map(({ input, file }) => ({ input, file })), {
          control,
          review,
          ...(preflight === undefined ? {} : { preflight }),
          localeOf: () => locale,
          batchSize,
          parallel,
          draftEngine,
          secrets,
          ...(flags.ai === false ? { noAi: true } : {}),
          ...(status === 'approved' ? { approved: true } : {}),
          ...(flags.fresh ? { fresh: true } : {}),
          kept: new Set(toRun.filter((f) => f.state === 'kept').map((f) => f.file)),
          noun: 'project',
        })
        toRun.forEach((f, i) => ends.set(f.input, results[i]!))
      }
    }

    const final = resolutions.map((r): ProjectEnd => ends.get(r.input) ?? { tally: 'failed', detail: 'never ran' })
    return endWith(resolutions.map((r, i) => ({ input: r.input, end: final[i]! })))
  } finally {
    unwatchFile()
    untell()
  }
}
