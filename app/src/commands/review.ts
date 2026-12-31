import { gaveUpReason } from '../logs/excerpt.js'
import { mkdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import type Database from 'better-sqlite3'
import { groupFor, OTHER_GROUP } from '../review/message.js'
import { agentEngineLabel, agentModel as resolveAgentModel, agentSpawnModel, type AgentRunOptions } from '../agent/providers.js'
import { pinnedLocaleWarning } from '../agent/antigravity-setup.js'
import { gateRun, hasProviderCheck, ProviderRefusal, quotaRecheck, type ProviderCheck } from '../agent/agy-check.js'
import { defaultExec } from '../agent/discover.js'
import type { ProbeExec } from '../agent/providers.js'
import { createLocalChat, localIdleTimeoutMs, localModelId, resolveLocalTarget, type LocalChat } from '../draft/local-chat.js'
import { auditPromptVariant, createLocalAdjudicator } from '../review/local.js'
import {
  auditEntries,
  DEFAULT_BATCH_SIZE,
  type Adjudicator,
  type Verdict,
  type VerdictCache,
} from '../audit/audit.js'
import {
  encodeMarker,
  MARKER_HEADER,
  writtenByEarlierVersion,
  type ReviewMarker,
} from '../audit/resume.js'
import {
  endRun,
  configHash as computeConfigHash,
  engineId,
  finishRun,
  getAuditVerdict,
  getRun,
  openJobsDb,
  reapAbandonedRuns,
  pruneStaleConfigs,
  putAuditVerdict,
  markUsageLimit,
  recordBatchFailure,
  startRun,
} from '../jobs/index.js'
import { writeMcpConfig, MCP_ENV } from '../mcp/config.js'
import { pruneLogs } from '../logs/paths.js'
import { logRunEvent, openRunLog, withRunLog, type RunLog } from '../logs/run-log.js'
import { VERSION } from '../version.js'
import { loadPo, type Annotation } from '../po/po-file.js'
import type { RunControl } from '../run-control.js'
import { loadConfig } from '../config.js'
import { languageOf, resolveLocale, splitLocale } from '../wporg/locales.js'
import { readProjectPath } from '../wporg/projects.js'
import { tmKey } from '../audit/rules/index.js'
import { FIX_SUSPECT_RULE } from '../audit/repair.js'
import { effectiveEntries, findMemory, openDb } from '../storage/index.js'
import { trustsExisting } from '../rules/guidance.js'
import { isSkipFinding } from '../rules/custom.js'
import { takeSkipped } from '../rules/sandbox.js'
import type {
  AuditEntry,
  Locale,
  ReviewChoice,
  ReviewEntry,
  ReviewEntryOutcome,
  ReviewEvent,
  ReviewSummary,
} from '../types.js'

export interface ReviewOptions extends Partial<Omit<AgentRunOptions, 'provider'>> {
  // An agent CLI, or the experimental local reviewer. Defaults to the
  // configured one.
  provider?: ReviewChoice
  file: string
  locale: Locale
  outDir?: string
  noAi?: boolean
  batchSize?: number
  properNouns?: string[]
  // The strings in the file are approved already and are looked at again. The
  // memory is built from approved strings, so each would find itself there and
  // pass unread: it settles nothing, reaches no prompt, and is held against
  // nothing. The lookups that return the same strings are off as well.
  approved?: boolean
  // Ignore the verdicts an earlier run cached for this file and ask the model
  // again. The cache is still written, so the next run resumes from this one.
  fresh?: boolean
  // Lets the caller park the run between batches, or end it early and come back.
  control?: RunControl
  db?: Database.Database
  jobsDb?: Database.Database
  adjudicate?: Adjudicator
  // Stands in for the local model's transport, for tests.
  localChat?: LocalChat
  onProgress?: (event: ReviewEvent) => void
  // Keeps prompts, agent output and entries beside the run log. Off unless asked.
  debug?: boolean
  // Where a warning about the run log itself goes; stderr unless a caller,
  // a test or a screen that owns the terminal, wants the line.
  onWarn?: (line: string) => void
  // The provider check, antigravity's sign-in and quota or codex's sign-in
  // and model, started by the caller beside the run rather than inside it,
  // so it costs the run nothing until the first batch, where it is awaited
  // for at most ten seconds (thirty for codex). Ignored for a provider with
  // no check and on a rules-only run.
  preflight?: Promise<ProviderCheck | undefined>
  // Runs agy for the quota read after a failed batch; tests pass a fake.
  // codex has no quota to read, so it is never used for codex.
  providerExec?: ProbeExec
  // Told the run's id the moment its row exists, so a caller can ask after
  // the run whether it had a problem worth a report. A run that throws has no
  // summary to carry the id, and that is one of the runs a report is for.
  onRunStarted?: (runId: number) => void
}

// The name says whether a model was in the loop, because that decides whether
// anything beyond mechanical whitespace could have been repaired.
const OUTPUT_SUFFIXES = { rules: 'problems', ai: 'repaired' } as const

// Exported so a batch can find, before anything runs, two inputs that would
// write the same file: with --out-dir, two folders' foo-tr.po both land on
// one foo-tr-repaired.po, and the last writer would silently win.
export function outputPath(file: string, opts: { outDir?: string; noAi?: boolean }): string {
  const dir = opts.outDir ?? dirname(file)
  const suffix = opts.noAi ? OUTPUT_SUFFIXES.rules : OUTPUT_SUFFIXES.ai
  return join(dir, `${basename(file, extname(file))}-${suffix}.po`)
}

/**
 * Whether a file is named as a review's output. Read from the name alone,
 * the way outputPath writes it: the menu's pickers refuse to mark one for a
 * batch, since reviewing a problems file is reviewing the review, and a
 * batch marked with `*` across a folder of finished reviews would otherwise
 * pick up every output beside its input.
 */
export function isReviewOutput(file: string): boolean {
  const name = basename(file).toLowerCase()
  return Object.values(OUTPUT_SUFFIXES).some((suffix) => name.endsWith(`-${suffix}.po`))
}

function readGlossary(locale: Locale, injected?: Database.Database) {
  if (injected) return effectiveEntries(injected, locale)
  const db = openDb()
  try {
    return effectiveEntries(db, locale)
  } finally {
    db.close()
  }
}

/**
 * What the memory holds for each entry, and which of those matches may settle
 * an entry without a model.
 *
 * Resolved once, here, because the rules read no database and one indexed
 * lookup per entry is cheaper than the alternative: asking the model to look
 * them up, one round trip at a time, for the 45% of entries the memory has
 * nothing useful to say about.
 *
 * The lookup falls back to a row with no context when an entry's own msgctxt
 * finds nothing. That fallback stays in `memory`, where it is only a hint in the
 * prompt, and is kept out of `exact`, because a msgctxt exists exactly where a
 * source is ambiguous and deciding from a row that ignored it would be deciding
 * the ambiguous case blind. An entry with no msgctxt is only ever looked up
 * without one, so its match is exact by construction.
 *
 * `weak` holds the keys whose every row is long text. findMemory has already
 * put normal rows first, so the prompt lists those ahead of the readme
 * wordings without being told which is which; only tm-conflict needs the set.
 */
function readMemory(
  entries: AuditEntry[],
  locale: Locale,
  injected?: Database.Database,
): { memory: Map<string, readonly string[]>; exact: Set<string>; weak: Set<string> } {
  const db = injected ?? openDb()
  try {
    const memory = new Map<string, readonly string[]>()
    const exact = new Set<string>()
    const weak = new Set<string>()
    for (const entry of entries) {
      const hits = findMemory(db, entry.msgid, locale, entry.msgctxt)
      if (hits.length === 0) continue
      const key = tmKey(entry.msgid, entry.msgctxt)
      memory.set(key, hits.map((h) => h.target))
      if (hits.every((h) => h.weight === 'low')) weak.add(key)
      // Every alternative comes from one lookup, so they share a context and
      // the first answers for all of them.
      if (!entry.msgctxt || hits[0]!.context === entry.msgctxt) exact.add(key)
    }
    return { memory, exact, weak }
  } finally {
    if (!injected) db.close()
  }
}

function submitted(entry: AuditEntry): boolean {
  return entry.msgstr.some((s) => s !== '')
}

/**
 * Whether the text of a verdict leaves nothing to do on the entry.
 *
 * The model's fix and the memory's approved wording do, a fix that brought in
 * something of its own included: it was kept, and its note says what to weigh.
 * A repair by the rules is a space or a locale rule's word, and says nothing of
 * the rest. Such an entry is settled when the memory has the text approved, or
 * when the model read it and found nothing wrong. With no AI, only the first can
 * be.
 */
function isSettled(verdict: Verdict, noAi: boolean): boolean {
  if (verdict.text === undefined) return false
  if (verdict.repairedBy !== 'rules') return true
  if (verdict.approvedByMemory) return true
  return !noAi && !verdict.problem && !verdict.needsReview
}

// byRule: how often each rule fired over the flagged entries, for the reviewer
// and the stats page, never for the requester. A locale rule skipped as a
// runaway is counted here, under `custom`, on an entry flagged for something
// else: the maintainer's own statistic should show the rules file misbehaving.
// An entry whose only finding is the skip is not flagged, so it is not counted.
function tally(verdicts: Verdict[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const verdict of verdicts) {
    if (!verdict.problem && !verdict.needsReview) continue
    for (const rule of new Set(verdict.findings.map((f) => f.rule))) {
      counts[rule] = (counts[rule] ?? 0) + 1
    }
  }
  return counts
}

// Counted over the entries that were actually repaired, so every group is a
// subset of the number the requester message leads with. Tallying flagged
// entries instead would let a group exceed the count of fixes stated in the same
// sentence, which is the kind of arithmetic a reader checks.
//
// One increment per entry per distinct group: an entry the glossary rule and the
// model both caught is one glossary fix, not two. `tally` above deliberately
// counts it twice, because there the question is how often a rule fired.
function groupTally(verdicts: Verdict[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const verdict of verdicts) {
    if (verdict.text === undefined) continue
    // A fix-suspect is what the model's own fix broke, so it is no fault of the
    // contributor's and the message posted back to them must not count it. Left
    // in, it would land in `other`, which claims every rule the named groups do
    // not, and add a fault to the public tally that nobody they wrote made. A
    // locale rule skipped as a runaway is left out for the same reason: the
    // fault is the rules file's (maintainer ruling 2026-10-16).
    const groups = new Set(
      verdict.findings.filter((f) => f.rule !== FIX_SUSPECT_RULE && !isSkipFinding(f)).map((f) => groupFor(f.rule)),
    )
    // A repaired entry with no findings is a mechanical fix nothing named. It
    // still happened, so it lands in `other` rather than leaving the groups
    // unable to account for every entry the message claims.
    if (groups.size === 0) groups.add(OTHER_GROUP)
    for (const group of groups) counts[group] = (counts[group] ?? 0) + 1
  }
  return counts
}

// Long enough for the widest frame (113 columns, less the outcome column), and
// short enough that a batch of help-text paragraphs does not ship kilobytes of
// prose to a screen that shows one line of each. The screen truncates again to
// its own width.
const MSGID_DISPLAY_MAX = 80

/**
 * A msgid as one display line: whitespace runs, newlines included, collapsed to
 * a space, and an ellipsis where it was cut. A msgid holding a newline would
 * otherwise push every line below it down a row, in a panel whose height is
 * fixed.
 */
// Counted and cut by grapheme, not by UTF-16 unit, so an emoji's surrogate
// pair or a joined family sequence is kept whole or left out whole.
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function shortMsgid(msgid: string): string {
  return displayLine(msgid, MSGID_DISPLAY_MAX)
}

// A translation is shown to be read, and beside the one it replaced, so it may
// be longer than a msgid. A readme's page of prose is still cut.
const TEXT_DISPLAY_MAX = 300

/** A text of the catalogue as an event has it, for a page to show. */
export const shownText = (text: string): string => displayLine(text, TEXT_DISPLAY_MAX)

function displayLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const parts = Array.from(graphemes.segment(flat), (g) => g.segment)
  return parts.length <= max ? flat : `${parts.slice(0, max - 1).join('').trimEnd()}…`
}

/**
 * Why a person has to look. What a rule proved stands whatever the model said,
 * and the model's reason can then be that the text looks fine. Otherwise the
 * reason is the model's own, or that the batch failed.
 */
function whyFlagged(verdict: Verdict): string {
  const isModels = verdict.unreviewed === true || verdict.findings.some((f) => f.rule.startsWith('ai:'))
  const proved = isModels ? undefined : verdict.findings.find((f) => f.severity === 'error')
  return proved?.message ?? verdict.reason
}

// The order matters: a failed batch's entries are also problems, and a repair is
// the more useful thing to say about an entry than that it was wrong, since
// the file already holds the fix.
function landed(verdict: Verdict, entry: AuditEntry | undefined): ReviewEntry {
  const outcome: ReviewEntryOutcome = verdict.unreviewed
    ? 'unreviewed'
    : verdict.text !== undefined
      ? 'repaired'
      : verdict.problem || verdict.needsReview
        ? 'flagged'
        : 'approved'
  // `repaired` is the rules' note to themselves that they rewrote the text,
  // not a fault anyone needs named.
  const rules = [...new Set(verdict.findings.map((f) => f.rule))].filter((r) => r !== 'repaired')
  const line = (text: string | undefined): string => displayLine(text ?? '', TEXT_DISPLAY_MAX)
  const before = entry?.msgstr[0]
  const after = verdict.text === undefined ? before : verdict.text[0]
  const text = line(after)
  // Compared before the cut: a repair near the end of a long text is a repair,
  // and an entry that said nothing of what it replaced would look like less.
  const differs = displayLine(before ?? '', Infinity) !== displayLine(after ?? '', Infinity)
  return {
    key: verdict.key,
    msgid: shortMsgid(entry?.msgid ?? verdict.key),
    outcome,
    ...(rules.length > 0 ? { rules } : {}),
    ...(text === '' ? {} : { text }),
    ...(outcome === 'repaired' && differs ? { was: line(before) } : {}),
    ...(outcome === 'flagged' || outcome === 'unreviewed' ? { reason: line(whyFlagged(verdict)) } : {}),
  }
}

/**
 * An event as the run log keeps it. The log has the engine and the file in its
 * run-start line, and stays as it was before the web interface wanted more.
 */
function logged(event: ReviewEvent): ReviewEvent {
  if (event.type !== 'start') return event
  const { project: _project, reviewer: _reviewer, locale: _locale, ...rest } = event
  return rest
}

function addTally(into: Record<string, number>, from: Record<string, number>): Record<string, number> {
  for (const [rule, n] of Object.entries(from)) into[rule] = (into[rule] ?? 0) + n
  return into
}

// Names the locale team maintains in config.json, keyed by language so a
// regional locale (pt-br) or a translation set (nl/formal) still picks up the
// language's list. languageOf rather than a split on - and _, which left
// nl/formal reading only its own key.
export function configuredProperNouns(locale: Locale): string[] {
  let all: Record<string, string[]>
  try {
    all = loadConfig().properNouns ?? {}
  } catch {
    return []
  }
  const language = languageOf(locale)
  return [...(all[locale] ?? []), ...(language === locale ? [] : (all[language] ?? []))]
}

export async function reviewFile(opts: ReviewOptions): Promise<ReviewSummary> {
  // Read once, at the top: a run must not change agent part way because the
  // setting moved underneath it, and every verdict it caches is keyed by this.
  const provider = opts.provider ?? loadConfig().reviewProvider
  // `none` is a standing choice to review without AI, so it is --no-ai
  // without having to say so on every run. Folded in here rather than at each
  // caller, so the CLI, both TUI screens and fetch cannot disagree about it,
  // and so nothing below can reach for an agent the person never set up.
  const noAi = opts.noAi === true || provider === 'none'
  // A local model has no CLI and no MCP. It gets its own adjudicator, its own
  // prompt variant in every key, and an engine id that names the server and
  // model (`local:ollama:<model>`), so its verdicts can never be served as an
  // agent's or the other way round. Resolved here, before the run row exists,
  // so a target with no model is refused rather than recorded as a failure.
  const localSettings = provider === 'local' && !noAi ? loadConfig() : undefined
  const local = localSettings ? resolveLocalTarget(localSettings, opts.model) : undefined
  const agent = provider === 'local' || provider === 'none' ? undefined : provider
  // What the engine id records. An explicit --model settles it, then the model
  // chosen in polyglots config; otherwise ask the provider what it is
  // configured to run, because antigravity chooses its own from its settings file and a verdict Flash formed must not be
  // served as Pro's. Undefined for claude, and for an antigravity whose
  // settings cannot be read, which records the bare provider name exactly as
  // every row written before this did. codex records its model and its effort
  // both, since the same model at another effort reaches other verdicts.
  const resolved = agent ? resolveAgentModel(agent, loadConfig(), opts.model) : {}
  const spawnModel = agent && !noAi ? agentSpawnModel(agent, resolved) : {}
  const agentModel = agent ? agentEngineLabel(agent, resolved) : undefined
  const engine = local ? engineId(localModelId(local), 'local') : engineId(agentModel, provider)
  const adjudicate = local ? (opts.adjudicate ?? createLocalAdjudicator(opts.localChat ?? createLocalChat(local, { idleTimeoutMs: localIdleTimeoutMs(localSettings!) }), engine)) : opts.adjudicate
  const glossary = readGlossary(opts.locale, opts.db)
  if (glossary.length === 0) {
    throw new Error(
      `No cached glossary for locale "${opts.locale}". Set the locale up with: polyglots setup --locale ${opts.locale} (or only the glossary: polyglots glossary sync --locale ${opts.locale})`,
    )
  }

  const po = await loadPo(opts.file)
  // Before the job row and before any agent: a run that would write the wrong
  // number of forms is refused, not recorded as one that failed.
  po.requirePluralForms(opts.locale)
  const pluralForms = po.promptPluralForms()
  const pluralDistribution = po.pluralDistribution()
  const all = po.auditEntries()
  const reviewable = all.filter(submitted)
  // Not of a file for another language than this run's: the project would be
  // right, and the page of this locale would have none of the strings.
  const language = resolveLocale(po.headers['Language']?.trim() ?? '')
  const isForeign = language !== undefined && language.slug !== splitLocale(opts.locale).slug
  const projectPath = isForeign ? undefined : readProjectPath(po.headers)
  const project = displayLine(po.headers['Project-Id-Version'] ?? '', TEXT_DISPLAY_MAX)
  // Every event reaches the run log before the caller's handler, so an event
  // whose handler throws is still on record, and the run log cannot drift from
  // what the screen was told. Nothing is logged before the run row exists: a
  // run log is named by its run.
  let runLog: RunLog | undefined
  const forward = opts.onProgress ?? (() => {})
  const emit = (event: ReviewEvent) => {
    if (runLog) logRunEvent(runLog, logged(event))
    forward(event)
  }
  // Whatever an earlier run in this process left unreported (a rules try in
  // the TUI, say) is not this run's to name. A pattern skipped back then is
  // named again below if this run asks for it.
  takeSkipped()

  const target = outputPath(opts.file, { ...(opts.outDir === undefined ? {} : { outDir: opts.outDir }), noAi })
  const properNouns = opts.properNouns ?? configuredProperNouns(opts.locale)
  const batchSize = opts.batchSize ?? DEFAULT_BATCH_SIZE

  // An unfinished review used to be recovered from a marker in the output
  // file's header, with the flagged entries read back out of the file itself.
  // Both are gone: what a previous run decided is in the job store, keyed by
  // what it looked at, so resuming is just a cache that already has most of
  // its answers. A marker written by 0.2.0 through 0.4.0 is ignored, and the
  // run starts over, exactly as the FORMAT=2 bump did in 0.3.0.
  const jobs = opts.jobsDb ?? openJobsDb()
  const ownsJobsDb = opts.jobsDb === undefined
  // Clear rows a hard kill left at `running` before opening a new one, so the
  // history this run joins does not already claim two jobs are in flight. Only
  // rows whose process is gone are touched; a genuinely concurrent run is left
  // alone. Deliberately not done in `stats`, which promises to write nothing.
  reapAbandonedRuns(jobs)

  // Everything below opens a run in `jobs` and does real work against it, so
  // from here on a throw (a caller's onProgress blowing up, a batch that
  // could not even produce an unreviewed verdict) must not leak the handle
  // this call opened, nor leave history claiming the run is still going.
  let runId: number | undefined
  let summary: ReviewSummary
  // Set when the run gave up by itself, which ends it as failed. One the
  // person stopped has work pending too, and is no failure.
  let failed: string | undefined
  // Here rather than beside the gate that creates it, so the catch below can
  // settle a quota read a failed batch started: a run that throws after one
  // would otherwise write run-end with the read still out, and its quota line
  // would land after the line that says how the run ended.
  let recheck: ReturnType<typeof quotaRecheck> | undefined
  try {
    const config = computeConfigHash({ locale: opts.locale, glossary, properNouns })
    // The cache holds verdicts for the current configuration and nothing else.
    //
    // Not on a rules-only run, which neither reads nor writes a verdict. The
    // rows it would delete are an agent's, formed under a glossary or rule set
    // that has since changed, and they come back into use if that change is
    // undone. A run that judged nothing is not the one to decide they are
    // garbage; the next run that does judge prunes them exactly as before.
    if (!noAi) pruneStaleConfigs(jobs, 'audit_verdict', opts.locale, config)

    // A marker written by 0.2.0 through 0.4.0 no longer means anything, and this
    // run will review the file from the top. Saying nothing would look like a
    // resume that silently redid five hours of work.
    //
    // Only for those, though. This build writes a marker on every save, so
    // firing on the header's mere presence told a reviewer their unfinished
    // work had been discarded every time they re-ran over the same submission,
    // when in fact the run was about to serve most of it from the cache.
    if (!opts.fresh) {
      const previous = await loadPo(target).catch(() => undefined)
      const header = previous?.headers[MARKER_HEADER]
      if (header !== undefined && writtenByEarlierVersion(header)) emit({ type: 'marker-ignored', file: target })
    }

    // --no-ai reaches no model, so there is nothing to cache and nothing to reuse.
    const store: VerdictCache | undefined = noAi
      ? undefined
      : {
          get: (key) => (opts.fresh ? undefined : getAuditVerdict(jobs, key)),
          put: (key, verdict) => putAuditVerdict(jobs, key, verdict),
        }

    runId = startRun(jobs, {
      file: opts.file,
      ...(po.headers['Project-Id-Version'] ? { project: po.headers['Project-Id-Version'] } : {}),
      command: 'review',
      locale: opts.locale,
      nplurals: po.nplurals,
      batchSize,
      // --no-ai reaches no model, so nothing in this run was judged by one.
      // History cannot be backfilled, and a per-engine quality breakdown built
      // on it later would be reading rule findings as Claude's opinions.
      engine: noAi ? 'rules' : engine,
      ...(opts.approved ? { approved: true } : {}),
    })
    const id = runId
    opts.onRunStarted?.(id)

    pruneLogs()
    const warn = opts.onWarn ?? ((line: string) => process.stderr.write(line + '\n'))
    runLog = openRunLog({
      runId: id,
      startedAt: getRun(jobs, id)!.startedAt,
      debug: opts.debug === true,
      warn,
    })
    runLog.write('run-start', {
      command: 'review',
      file: opts.file,
      locale: opts.locale,
      engine: noAi ? 'rules' : engine,
      provider,
      model: opts.model ?? null,
      batchSize,
      version: VERSION,
      node: process.version,
      platform: process.platform,
      pid: process.pid,
    })
    // Said once, on screen and in the log, with the folder: a debug run keeps
    // every prompt and answer, catalogue text included, and a setting left on
    // by accident should be noticed at the next run rather than found later.
    if (runLog.debugDir) {
      runLog.write('debug', { dir: runLog.debugDir })
      warn(`Debug mode: prompts and agent output are saved in ${runLog.debugDir}`)
    }

    // Made current for everything the run does from here, so spawnAgent finds
    // the log without an agent option of its own.
    summary = await withRunLog(runLog, async (): Promise<ReviewSummary> => {
      emit({
        type: 'start',
        file: opts.file,
        total: all.length,
        reviewable: reviewable.length,
        ...(project === '' ? {} : { project }),
        // The same words as reviewerLabel in src/cli.ts, which has the config
        // and not what this run resolved from it.
        reviewer: noAi ? 'rules only' : local ? localModelId(local) : engine,
        locale: opts.locale,
      })

      if (agent === 'antigravity' && !noAi) {
        // An older registration names one locale, which wins over the run's.
        const pinned = pinnedLocaleWarning(homedir(), opts.locale)
        if (pinned !== undefined) warn(pinned)
      }

      // Nothing reads it on --no-ai or for a local model, which has no MCP.
      const mcpConfigPath =
        opts.mcpConfigPath ?? (noAi || local ? '' : await writeMcpConfig({ env: { [MCP_ENV.locale]: opts.locale } }))

      const marker: ReviewMarker = {
        done: 0,
        of: 0,
        problems: 0,
        unreviewed: 0,
        repaired: 0,
        byRule: {},
      }

      // A large submission is hundreds of batches and hours of wall clock, so the file
      // is rewritten after every one, marker and all. Losing it to a Ctrl+C is not
      // acceptable, and re-parsing the source each time is cheaper than the AI call
      // that preceded it.
      const decided: Verdict[] = []
      // Entries in batches the run never reached. Reported by auditEntries rather
      // than derived here, so a stopped run cannot mis-state what it looked at.
      let pending = 0
      let wrote = false
      const persist = async (): Promise<number> => {
        const annotations = new Map<string, Annotation>()
        for (const verdict of decided) {
          // A repair with nothing else wrong is neither a problem nor a guess, and it
          // still belongs in the file: it is the only copy of the correction. So
          // does an entry a locale pattern ran away on, which the model may have
          // cleared without ever being asked about the pattern: the problems file
          // is where the maintainer learns which entry it hung on.
          if (!verdict.problem && !verdict.needsReview && verdict.text === undefined && !verdict.findings.some(isSkipFinding)) continue
          const notes = verdict.findings.map((f) => f.message)
          annotations.set(verdict.key, {
            // A verdict with no findings still has to say something: keepOnly would
            // otherwise fall back to a generic note, and the model's own reason is
            // the better line to give the human reading the file.
            notes: notes.length > 0 ? notes : [verdict.reason],
            ...(verdict.text === undefined ? {} : { text: verdict.text }),
            settled: isSettled(verdict, noAi),
          })
        }
        if (opts.outDir) await mkdir(opts.outDir, { recursive: true })
        const out = await loadPo(opts.file)
        out.keepOnly(annotations)
        out.setHeader(MARKER_HEADER, encodeMarker(marker))
        await out.save(target)
        // A file holding nothing but the marker is bookkeeping, not a result, so it
        // is not announced.
        if (!wrote && annotations.size > 0) {
          wrote = true
          emit({ type: 'written', file: target })
        }
        return annotations.size
      }

      // antigravity and codex are checked. A signed-out agy waits a minute on
      // a sign-in nobody will complete, once per attempt, and an empty quota
      // fails every batch without saying so; a signed-out codex, or one whose
      // plan lacks the model, fails every batch the same way. Claude answers
      // its own sign-in without prompting, and a rules-only run reaches no
      // agent at all.
      //
      // Awaited from auditEntries just before its first batch, not here: the
      // rules pass runs beside the check, and a resume the cache answers in
      // full never waits on it or is refused by it. The quota read after a
      // failed batch is antigravity's alone, and exists only once the check
      // said signed in; see quotaRecheck for why nothing short of that may
      // run /usage. codex prints no quota to read.
      //
      // The gate gets the bare model and effort, not the engine label: the
      // label is for the cache key, and codex's verdict is matched on the
      // model it asked about.
      const checked = agent !== undefined && hasProviderCheck(agent) && !noAi ? agent : undefined
      const preflight = checked ? opts.preflight : undefined
      const beforeBatches = preflight
        ? async () => {
            const check = await gateRun({
              preflight,
              provider: checked!,
              model: resolved.model,
              ...(resolved.effort === undefined ? {} : { effort: resolved.effort }),
              log: (kind, fields) => runLog?.write(kind, fields),
              warn,
            })
            if (checked === 'antigravity' && check?.signIn.state === 'signed-in') {
              recheck = quotaRecheck(opts.providerExec ?? defaultExec, (kind, fields) => runLog?.write(kind, fields), opts.bin, {
                model: resolved.model,
                onEmpty: (batches) => markUsageLimit(jobs, id, batches),
              })
            }
          }
        : undefined

      const remembered = opts.approved ? undefined : readMemory(reviewable, opts.locale, opts.db)
      // A verdict carries the key, which glues the msgctxt on; the list shows the msgid.
      const entryOf = new Map(reviewable.map((e) => [e.key, e]))
      const verdicts = await auditEntries({
        entries: reviewable,
        ...(remembered === undefined ? { approved: true } : { tm: remembered.memory, memoryExact: remembered.exact }),
        ...(remembered !== undefined && remembered.weak.size > 0 ? { tmWeak: remembered.weak } : {}),
        locale: opts.locale,
        nplurals: po.nplurals,
        ...(pluralForms === undefined ? {} : { pluralForms }),
        ...(pluralDistribution === undefined ? {} : { pluralDistribution }),
        glossary,
        properNouns,
        mcpConfigPath,
        batchSize,
        engine,
        configHash: config,
        ...(local || opts.approved
          ? { promptVariant: auditPromptVariant(opts.locale, { tools: local === undefined, approved: opts.approved === true }) }
          : {}),
        ...(noAi ? { noAi: true } : opts.noAi === undefined ? {} : { noAi: opts.noAi }),
        ...(store ? { store } : {}),
        ...(opts.control ? { control: opts.control } : {}),
        onStopped: (info) => {
          pending = info.pending
          if (info.reason === 'breaker') failed = gaveUpReason(info.failed, info.error)
          // Rewind past a failed streak, so the marker written into the file does
          // not claim batches whose verdicts were dropped. Nothing reads `done`
          // back: this is about what a person opening the file is told, not about
          // what the next run does. The next run re-attempts those entries because
          // no verdict was ever cached for them.
          marker.done = Math.min(marker.done, info.lastGood)
        },
        ...(adjudicate ? { adjudicate } : {}),
        // The agent options mean nothing to a local model, and `provider` must
        // never reach runAgent as `local`: the audit would spawn the default CLI.
        ...(agent && opts.bin ? { bin: opts.bin } : {}),
        ...(agent ? { provider: agent } : {}),
        // Every field the spawn needs is named here: auditEntries builds its own
        // agent options field by field, so a field left out is dropped without a
        // word. For codex that is the resolved model and the effort.
        ...spawnModel,
        onRules: (r) =>
          emit({
            type: 'rules-done',
            flagged: r.flagged,
            settled: r.settled,
            suspects: r.suspects,
            memoryApproved: r.memoryApproved,
            memoryRepaired: r.memoryRepaired,
            ...(opts.approved || trustsExisting(opts.locale) ? {} : { memoryNotTrusted: true as const }),
          }),
        ...(beforeBatches ? { beforeBatches } : {}),
        onBatchStart: (b) => emit({ type: 'batch-start', index: b.index, of: b.of, size: b.size, at: Date.now() }),
        onActivity: (a) => emit({ type: 'activity', ...a, at: Date.now() }),
        // Entries an earlier run already judged. They belong in the output file
        // from the first write, not only in the last one, or a run interrupted
        // part way through a resume would write a file that had lost them.
        onCached: async (cached) => {
          emit({ type: 'cached', entries: cached.length, batches: Math.ceil(cached.length / batchSize), problems: cached.filter((v) => v.problem).length })
          decided.push(...cached)
          await persist()
        },
        onBatch: async (b) => {
          // Before anything that can throw, so the reason outlives the run. The
          // last attempt gave the batch up only when the batch is marked failed;
          // otherwise the retry rescued it and every row is an attempt that failed.
          for (const a of b.attempts ?? []) {
            recordBatchFailure(jobs, {
              runId: id,
              batch: b.index,
              attempt: a.attempt,
              size: b.size,
              phase: 'review',
              reason: a.reason,
              ms: a.ms,
              final: b.failed !== undefined && a.attempt === b.attempts!.length,
              at: Date.now(),
            })
          }
          decided.push(...b.verdicts)
          marker.done = b.index
          marker.of = b.of
          marker.problems += b.verdicts.filter((v) => v.problem).length
          marker.unreviewed += b.verdicts.filter((v) => v.unreviewed).length
          marker.repaired += b.verdicts.filter((v) => v.text !== undefined).length
          addTally(marker.byRule, tally(b.verdicts))
          await persist()
          // Before the batch's terminal event, so a screen that redraws on that one
          // already has the entries it is about to list.
          emit({ type: 'entries', index: b.index, entries: b.verdicts.map((v) => landed(v, entryOf.get(v.key))) })
          // A batch given up is the moment the quota is most worth reading
          // again: three in a row trip the breaker, and the log should say
          // whether an empty quota was why.
          if (b.failed) recheck?.afterFailure({ batch: b.index, reason: b.failed })
          // One terminal event per batch: the reducer counts either as progress, so
          // emitting both would advance the bar twice.
          if (b.failed) emit({ type: 'batch-failed', index: b.index, size: b.size, reason: b.failed, at: Date.now() })
          else emit({ type: 'batch-done', index: b.index, problems: b.problems, at: Date.now() })
        },
      })

      await recheck?.settle()

      const problems = verdicts.filter((v) => v.problem)
      // Set only when the run was stopped part way, by auditEntries, which is the
      // only thing that knows exactly which batches it never reached.

      const needsReview = verdicts.filter((v) => v.needsReview)

      // The marker is accumulated per batch so a Ctrl+C between batches leaves a
      // usable one, but these are the authority at the end: a run that dropped an
      // untrusted tail must not leave those counts behind in the header. The summary
      // then reads the same numbers, so the file and the report cannot disagree.
      marker.problems = problems.length
      marker.unreviewed = verdicts.filter((v) => v.unreviewed).length
      marker.repaired = verdicts.filter((v) => v.text !== undefined).length
      marker.byRule = tally(verdicts)

      // The rules-only path decides everything up front, so nothing was persisted yet.
      decided.length = 0
      decided.push(...verdicts)
      const written = await persist()

      const result: ReviewSummary = {
        file: opts.file,
        locale: opts.locale,
        ...(opts.approved ? { approved: true as const } : {}),
        ...(projectPath === undefined ? {} : { projectPath }),
        total: all.length,
        skipped: all.length - reviewable.length,
        reviewed: reviewable.length,
        problems: marker.problems,
        needsReview: needsReview.length,
        approvable: reviewable.length - problems.length - needsReview.length - pending,
        pending,
        ...(failed === undefined ? {} : { failed }),
        unreviewed: marker.unreviewed,
        repaired: marker.repaired,
        written,
        byRule: marker.byRule,
        byGroup: groupTally(verdicts),
      }

      if (written > 0) result.problemsFile = target
      // Nothing was flagged, so the only thing left in the file is the marker,
      // which nothing reads back. A finished review has said all it has to say, so
      // the file goes rather than sitting there looking like a result. A run that
      // was stopped part way keeps it: it has entries nothing has looked at yet,
      // and no file at all reads as "nothing to fix here".
      else if (pending === 0) await rm(target, { force: true })

      // Written once, from the same numbers the caller is about to be given, so the
      // history and the report cannot disagree. A run stopped part way is ended
      // rather than marked done: it has no totals worth freezing. It ends as
      // `stopped`, not as a fault, when the operator asked for it, and as
      // `failed` when it gave up. What it got through is cached for the run
      // that resumes it in both cases: nothing of a resume reads the ending.
      if (pending > 0) {
        if (failed === undefined) endRun(jobs, id, 'stopped')
        else endRun(jobs, id, 'failed', undefined, 'breaker')
        // With no wait after the row, so whoever hears of it, and a signal
        // that ends the process, finds the history saying the same.
        if (failed !== undefined) emit({ type: 'stopping', cause: 'failed', message: failed, at: Date.now() })
      } else {
        finishRun(jobs, id, {
          entries: result.reviewed,
          flagged: result.problems,
          repaired: result.repaired,
          unreviewed: result.unreviewed,
          approvable: result.approvable,
          byCategory: result.byRule,
        })
      }
      return result
    })
  } catch (err) {
    await recheck?.settle()
    // The provider check refused, for the person's sign-in or quota. Only a
    // person stops a run, so it has failed, with the reason on record, which
    // keeps it out of the problem reports. The caller is handed the refusal to say.
    if (err instanceof ProviderRefusal) {
      runLog?.write('run-end', { ended: 'failed', reason: 'provider' })
      if (runId !== undefined) endRun(jobs, runId, 'failed', undefined, 'provider')
      throw err
    }
    // A run in progress when this throws is neither done nor still running: mark
    // it stopped so history does not claim otherwise, before the handle it needs
    // to do that is closed underneath it.
    runLog?.write('run-end', { ended: 'failed', error: err instanceof Error ? err.message : String(err) })
    if (runId !== undefined) endRun(jobs, runId, 'failed')
    throw err
  } finally {
    if (ownsJobsDb) jobs.close()
  }

  // Outside the try on purpose: by here the run's history is settled, and a
  // caller whose progress handler throws must not be able to rewrite it. A
  // failed notification is not a failed review.
  // Each runaway pattern once per run, however many entries it would have
  // run on: the entry where it hung carries the finding, this the summary line.
  // Named by label, and two patterns can share a note, so the same line once.
  const skippedRules = [...new Set(takeSkipped().map((s) => s.label))]
  if (skippedRules.length > 0) summary.skippedRules = skippedRules
  // run-end after done rather than beside finishRun, so it is the log's last
  // line, the one a reader looks for to learn how the run ended. In a finally,
  // so a caller whose done handler throws still leaves the run's end recorded.
  try {
    emit({ type: 'done', summary })
  } finally {
    runLog?.write(
      'run-end',
      summary.pending > 0
        ? summary.failed === undefined ? { ended: 'stopped' } : { ended: 'failed', reason: 'breaker' }
        : { ended: 'done', reviewed: summary.reviewed, problems: summary.problems, unreviewed: summary.unreviewed },
    )
  }
  return summary
}
