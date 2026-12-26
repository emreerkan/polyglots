import { text } from 'node:stream/consumers'
import { localReviewBatchSize } from '../review/local.js'
import { batchAdvice } from '../agent/providers.js'
import { suggestProjects, type ProjectSearch } from '../commands/project-search.js'
import { fetchOutDir, type fetchProjects, type resolveProjects, type Fetched, type Resolution } from '../commands/fetch.js'
import { describeChecked, describeDownload, describeResolution, endOfResolution, waitNotice, type ProjectEnd } from '../commands/fetch-report.js'
import { loadSecrets } from '../config.js'
import { loadLocaleRules } from '../rules/load.js'
import { parseProjectLines, type FetchStatus } from '../wporg/projects.js'
import { UsageError, parseDraftEngine, parsePositiveInt, secretForEngine } from './args.js'
import { parseParallel, printBatchEnd, runBatchJobs, startProviderCheck, type BatchCli } from './batch.js'
import { requireLocale } from './locale.js'
import { createFetchProgressReporter } from './fetch-progress.js'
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
}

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
  if (raw === 'waiting' || raw === 'untranslated') return raw
  throw new UsageError(
    raw === undefined
      ? '--get is required: waiting (to review) or untranslated (to translate)'
      : `--get must be waiting (to review) or untranslated (to translate), got "${raw}"`,
  )
}

/**
 * `polyglots fetch`: resolve a list of projects, download their waiting or
 * untranslated strings, and review or translate every one.
 *
 * The status decides the action. Waiting strings are somebody's submission and
 * are reviewed; untranslated ones are translated. Never both, so a run can never
 * translate over the submissions other contributors are waiting on.
 *
 * Both databases are opened once for the batch and handed to every job. Each
 * job opening its own would put several writers on one WAL file from one
 * process for no gain, and better-sqlite3 is synchronous, so jobs sharing a
 * handle cannot interleave a write.
 *
 * After the downloads it is the same batch a review of several local files
 * runs: runBatchJobs, then printBatchEnd.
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
  const review = status === 'waiting'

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

  cli.err(`Checking ${refs.length} ${refs.length === 1 ? 'project' : 'projects'} on translate.wordpress.org...`)
  const checking = createFetchProgressReporter(cli.progress, { title: 'Checking projects', verb: 'checked', total: refs.length }, cli.ui.err)
  const resolutions = await cli
    .resolveProjects(refs, {
      locale,
      status,
      onWait: (ms) => checking.note(waitNotice(ms)),
      onProgress: (e) => (e.state === 'checking' ? checking.working(e.input) : checking.ended(e.input, describeChecked(e.results, status))),
      readme: flags.readme !== false,
    })
    .finally(() => checking.finish())
  const suggested = await suggestProjects(resolutions, cli.projectSearch)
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

  const ends = new Map<string, ProjectEnd>()
  for (const r of resolutions) {
    const end = endOfResolution(r, status)
    if (end) ends.set(r.input, end)
  }

  const ready = resolutions.filter((r): r is Extract<Resolution, { state: 'ready' }> => r.state === 'ready')
  if (ready.length > 0) {
    cli.err(`Downloading ${ready.length} ${ready.length === 1 ? 'export' : 'exports'} to ${outDir}...`)
    const downloading = createFetchProgressReporter(
      cli.progress,
      { title: 'Downloading exports', verb: 'downloaded', total: ready.length, keep: true },
      cli.ui.err,
    )
    const fetched = await cli
      .fetchProjects(ready, {
        locale,
        status,
        outDir,
        onWait: (ms) => downloading.note(waitNotice(ms)),
        onProgress: (e) =>
          e.state === 'downloading' ? downloading.working(e.input) : downloading.ended(e.input, describeDownload(e.result)),
        ...(flags.force ? { force: true } : {}),
      })
      .finally(() => downloading.finish())
    const toRun: Array<Extract<Fetched, { file: string }>> = []
    for (const f of fetched) {
      if (f.state === 'failed') ends.set(f.input, { tally: 'failed', detail: `download failed: ${f.reason}` })
      else toRun.push(f)
    }
    if (toRun.length > 0) {
      const results = await runBatchJobs(cli, toRun, {
        review,
        ...(preflight === undefined ? {} : { preflight }),
        localeOf: () => locale,
        batchSize,
        parallel,
        draftEngine,
        secrets,
        ...(flags.ai === false ? { noAi: true } : {}),
        ...(flags.fresh ? { fresh: true } : {}),
        kept: new Set(toRun.filter((f) => f.state === 'kept').map((f) => f.file)),
        noun: 'project',
      })
      toRun.forEach((f, i) => ends.set(f.input, results[i]!))
    }
  }

  const final = resolutions.map((r): ProjectEnd => ends.get(r.input) ?? { tally: 'failed', detail: 'never ran' })
  return printBatchEnd(cli, resolutions.map((r, i) => ({ input: r.input, end: final[i]! })), 'Fetched', undefined, config.wporgUsername ?? '')
}
