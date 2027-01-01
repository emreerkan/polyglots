import { chunkByFile } from '../batch.js'
import { controlSpec } from './control.js'
import type { RunControl } from '../run-control.js'
import { BATCH_ATTEMPTS } from '../agent/providers.js'
import { MAX_FAILED_BATCHES } from '../progress/events.js'
import { DEFAULT_CONFIG } from '../config.js'
import { lookupsOfBatch, runAgent, type AgentRunOptions } from '../agent/run.js'
import { auditSrcHash } from '../jobs/hash.js'
import type { CachedVerdict, VerdictKey } from '../jobs/verdicts.js'
import type { AuditEntry, Finding, GlossaryEntry, Locale } from '../types.js'
import type { PluralDistribution } from '../po/plural-forms.js'
import { automatedChecks, buildAuditPrompt, promptTerms, type AuditCandidate } from './prompt.js'
import { removeInvisible } from './invisible.js'
import { judgeFix, repairMechanically } from './repair.js'
import { applyFixPatterns, isSkipFinding } from '../rules/custom.js'
import { CUSTOM_RULE } from '../rules/names.js'
import { auditBatchJsonSchema, mapAuditResults, type AuditResult } from './schema.js'
import {
  buildRuleContext,
  glossaryKey,
  glossaryMatches as glossaryFor,
  runRules,
  tmKey,
  type RuleContext,
} from './rules/index.js'
import { decideFromMemory } from './memory.js'
import { trustsExisting } from '../rules/guidance.js'

export interface Verdict {
  key: string
  problem: boolean
  findings: Finding[]
  reason: string
  unreviewed?: boolean
  needsReview?: boolean
  // The corrected translation, when a repair was made and accepted, and which
  // side made it. The rules repair what is computable; the model repairs the
  // rest.
  text?: string[]
  repairedBy?: 'rules' | 'model' | 'memory'
  // The memory had this very text approved, so nobody was asked about it.
  approvedByMemory?: true
}

export type Adjudicator = (
  batch: AuditCandidate[],
  opts: { locale: Locale; nplurals: number; pluralForms?: string; approved?: boolean } & AgentRunOptions,
) => Promise<AuditResult[]>

export interface BatchStart {
  index: number
  of: number
  size: number
}

export interface BatchProgress extends BatchStart {
  problems: number
  // The verdicts this batch decided, so a caller can persist as it goes rather
  // than holding hours of work in memory until the run ends.
  verdicts: Verdict[]
  // Set when the batch could not be adjudicated and its entries were marked
  // unreviewed.
  failed?: string
  // Every attempt that failed, the one a retry then rescued included, so a run
  // can keep the record the screen alone used to show.
  attempts?: FailedAttempt[]
}

export interface FailedAttempt {
  attempt: number
  reason: string
  ms: number
}

// Narrow on purpose: auditEntries needs a map from a key to a verdict, not a
// database. Tests pass a Map; review.ts passes one backed by jobs.db.
export interface VerdictCache {
  get(key: VerdictKey): CachedVerdict | undefined
  put(key: VerdictKey, verdict: CachedVerdict): void
}

export interface AuditOptions extends Partial<AgentRunOptions> {
  entries: AuditEntry[]
  locale: Locale
  nplurals: number
  // The catalogue's Plural-Forms header, set only above two forms, where the
  // prompt carries it and so the verdict key must too.
  pluralForms?: string
  // How the catalogue's plural formula spreads the numbers over the forms, for
  // the placeholder rule. Not part of the verdict key: what it changes is a
  // finding, and the key already covers the rendered findings.
  pluralDistribution?: PluralDistribution
  glossary: GlossaryEntry[]
  properNouns?: string[]
  // Every wording the memory holds for these sources, resolved by the caller.
  // The rules read no database, and the caller already has one open.
  tm?: Map<string, readonly string[]>
  // The keys in `tm` whose match was found under the entry's own context
  // rather than by falling back to a row without one. `tm` keeps the fallback
  // matches because they are a fair hint in a prompt; only these may settle an
  // entry without a model. Absent means none may.
  memoryExact?: ReadonlySet<string>
  // The keys in `tm` whose every row is long text, which the tm-conflict rule
  // does not hold a submission to. Absent means none.
  tmWeak?: ReadonlySet<string>
  // The entries are approved strings, looked at again. The caller hands over no
  // `tm` with them; this says so in the prompt and closes the agent's lookups
  // that return approved strings. The caller also sets `promptVariant`.
  approved?: boolean
  noAi?: boolean
  batchSize?: number
  // Lets a caller park or end the run at a batch boundary. A subscription that
  // runs out of quota mid-review wants to stop between calls and come back, not
  // abandon a call it has already paid for.
  control?: RunControl
  adjudicate?: Adjudicator
  // memoryApproved and memoryRepaired count what the memory settled without a
  // model, so a run that sends fewer batches than its size suggests says why.
  onRules?: (summary: { flagged: number; settled: number; suspects: number; memoryApproved: number; memoryRepaired: number }) => void
  onBatchStart?: (batch: BatchStart) => void
  // How often the agent has looked something up in the batch in progress, now
  // and then while it works (askAgent in src/agent/run.ts).
  onActivity?: (activity: { index: number; lookups: number }) => void
  // Awaited once, just before the first batch reaches the adjudicator, and
  // never when no batch is left after the rules and the cache. The provider
  // check waits here rather than before the call, so the rules pass runs
  // beside it, and a resume the cache answers in full is never held up or
  // refused by a provider it will not ask. A throw ends the audit there.
  beforeBatches?: () => Promise<void>
  // Awaited, so a caller writing to disk finishes before the next batch starts.
  onBatch?: (progress: BatchProgress) => void | Promise<void>
  // Called once if the run ended early. `lastGood` is the batch to resume after,
  // and `pending` counts every entry from there on, including a failed streak
  // that must be re-attempted rather than trusted. Reported rather than derived,
  // because a caller must never present an entry it did not look at as
  // approvable. `reason` says who stopped it: the person through the control,
  // or the breaker after `failed` batches in a row, the last one with `error`.
  // Both leave work pending, and only the second is a failure.
  onStopped?: (info: { pending: number; lastGood: number } & StopReason) => void
  // When present, an entry whose verdict is already known is never sent to the
  // model, and every verdict the model reaches is written back. Absent, this
  // behaves exactly as it did before: every entry is asked about every time.
  store?: VerdictCache
  // Which model produced a verdict, so two engines' opinions coexist rather
  // than one overwriting the other.
  engine?: string
  // Identifies the glossary, rules and prompt a verdict was formed under.
  // Required whenever `store` is set.
  configHash?: string
  // Set when the prompt is not the agents' usual one (the local reviewer's, or
  // that for approved strings), so its verdicts key apart per entry. See AuditContext.promptVariant for why this
  // is not folded into configHash.
  promptVariant?: string
  // The verdicts answered from the cache, handed over once before the first
  // batch runs. A caller that writes the output file after every batch needs
  // these in it from the start: they never pass through onBatch, so without
  // this an interrupted resume would write a file missing every entry an
  // earlier run had flagged.
  onCached?: (verdicts: Verdict[]) => void | Promise<void>
}

/** Who ended a run early. */
export type StopReason = { reason: 'operator' } | { reason: 'breaker'; failed: number; error: string }

// The config's own, so that a caller that names no size gets the same one.
export const DEFAULT_BATCH_SIZE = DEFAULT_CONFIG.batchSize

export const adjudicateWithAgent: Adjudicator = async (batch, opts) => {
  const payload = await runAgent(buildAuditPrompt(batch, opts.locale, opts.nplurals, opts.pluralForms, { approved: opts.approved === true }), auditBatchJsonSchema, opts)
  return mapAuditResults(batch, payload)
}

// Whether a finding leaves a question open about the contributor's text. A
// mechanical repair is decided, so it is nobody's open question. A locale rule
// skipped as a runaway is a question about the rules file, which the person
// reads in the problems file; counted here, it would make the entry a guess,
// and a guess reaches the contributor through the reply's caution and its
// verdict sentence (maintainer ruling 2026-10-16).
function leavesOpen(f: Finding): boolean {
  return f.rule !== 'repaired' && !isSkipFinding(f)
}

// Whether a finding speaks for the locale team's current choice: a glossary
// term, or a wording or pattern from the team's rules file. The notice that a
// locale rule was skipped speaks of the rules file, not of the text.
function speaksForTeam(f: Finding): boolean {
  return f.rule === 'glossary' || (f.rule === CUSTOM_RULE && !isSkipFinding(f))
}

function ruleReason(findings: Finding[]): string {
  return findings.map((f) => f.message).join('; ')
}

export async function auditEntries(opts: AuditOptions): Promise<Verdict[]> {
  // A locale whose approved strings are not reliable: nothing is settled from
  // the memory, and a submission that differs from it is not a finding, even
  // where rules.enable names tm-conflict. The rows still reach the prompt,
  // which says what they are worth.
  const trusted = trustsExisting(opts.locale)
  const ctx = buildRuleContext({
    locale: opts.locale,
    glossary: opts.glossary,
    nplurals: opts.nplurals,
    entries: opts.entries,
    ...(opts.properNouns ? { properNouns: opts.properNouns } : {}),
    ...(opts.tm && trusted ? { tm: opts.tm } : {}),
    ...(opts.tmWeak ? { tmWeak: opts.tmWeak } : {}),
    ...(opts.pluralDistribution ? { pluralDistribution: opts.pluralDistribution } : {}),
  })

  const verdicts = new Map<string, Verdict>()
  const candidates: AuditCandidate[] = []
  let memoryApproved = 0
  let memoryRepaired = 0

  for (const original of opts.entries) {
    // Repair what needs no judgment first, then let the rules judge the result.
    // An entry whose only fault was whitespace comes out clean here and takes
    // the ordinary path, rather than being condemned to a file nobody can fix.
    // Invisible characters go first: a byte order mark at either end is
    // whitespace to the whitespace repair, which would report it as such.
    const cleaned = removeInvisible(original.msgid, original.msgstr, opts.locale, original.msgidPlural)
    const visible = cleaned ? { ...original, msgstr: cleaned.forms } : original
    const restored = repairMechanically(visible)
    // Then the locale file's fix patterns, on the restored text: both are
    // mechanical, and the rules should judge what the two produced together.
    const fixed = applyFixPatterns({ ...original, msgstr: restored ?? visible.msgstr }, ctx.customPatterns ?? [], ctx.locale)
    const repaired = fixed?.forms ?? restored ?? cleaned?.forms
    const entry = repaired ? { ...original, msgstr: repaired } : original
    const mechanical: Finding[] = [
      ...(cleaned ? [{ rule: 'repaired', severity: 'suspect' as const, message: cleaned.note }] : []),
      ...(restored ? [{ rule: 'repaired', severity: 'suspect' as const, message: 'whitespace restored to match the source' }] : []),
      ...(fixed ? [{ rule: 'repaired', severity: 'suspect' as const, message: `locale rule: ${fixed.notes.join('; ')}` }] : []),
    ]
    const base = repaired ? { text: repaired, repairedBy: 'rules' as const } : {}

    const findings = [...mechanical, ...runRules(entry, ctx)]
    const errors = findings.filter((f) => f.severity === 'error')

    // Before the model and before --no-ai, because what the memory settles is
    // as decided on a rules-only run as on any other. Not cached with the
    // model's verdicts: it is recomputed from the memory on every run, so a
    // TMX import that changes an answer is seen at once, and nothing about it
    // can go stale in the verdict cache or needs the configuration hash to move.
    const key = tmKey(entry.msgid, entry.msgctxt)
    const decision = trusted ? decideFromMemory(entry, opts.tm?.get(key) ?? [], opts.memoryExact?.has(key) ?? false, opts.locale) : undefined
    // An approved translation outranks a suspect rule. On the file this was
    // measured on, every title-case and untranslated hit on an identical match
    // was a label or a brand the locale had approved exactly as written. It
    // does not outrank an error, which is a rule having proved the text broken.
    //
    // Nor a glossary miss, the one suspect that speaks for the locale rather
    // than guessing at it. The memory is what was approved, the glossary what
    // the locale says now, and they disagree exactly when a GTE has changed a
    // term: every string approved under the old one is then an identical
    // match. Settled here, those never reached the rule's reader or the model,
    // and on the Masteriyo run nineteen strings kept "eğitim" after the
    // glossary had made it "kurs". The cost is that a stem the rule cannot
    // see through (kitap, kitabı) now goes to the model instead of settling.
    //
    // The team's rules file is held to the same: a wording added to `mistakes`
    // is one the memory was approved with before the team rejected it.
    const teamFinding = findings.some(speaksForTeam)
    if (decision?.kind === 'approve' && errors.length === 0 && !teamFinding) {
      verdicts.set(entry.key, {
        key: entry.key,
        problem: false,
        findings: [],
        reason: 'identical to a translation the locale already approved',
        approvedByMemory: true,
        ...base,
      })
      memoryApproved += 1
      continue
    }
    // A setting the code reads is never written from the memory, for the reason
    // the prompt withholds the memory from one below. Its source left as it is
    // is not English left in place, and a memory row that translated it, a font
    // name in Hindi letters, would break what the submission had right.
    const control = controlSpec(entry) !== undefined
    if (decision?.kind === 'repair' && !control) {
      // The approved text is judged like any repair before it is accepted, so
      // a memory row that has itself gone wrong cannot be written in unseen.
      // A glossary miss or a team rule counts against it too, for the reason
      // above: here the tool would be the one writing the replaced wording
      // into the file.
      //
      // The fix patterns are applied first, as they are to a submission. They
      // are never reported as findings, so a wording one of them replaces would
      // pass this check and be written in as the memory has it.
      const corrected = applyFixPatterns({ ...entry, msgstr: decision.text }, ctx.customPatterns ?? [], ctx.locale)
      const text = corrected?.forms ?? decision.text
      const after = runRules({ ...entry, msgstr: text }, ctx)
      if (!after.some((f) => f.severity === 'error' || speaksForTeam(f))) {
        verdicts.set(entry.key, {
          key: entry.key,
          problem: true,
          findings: [
            ...findings.filter((f) => f.rule !== 'untranslated' && f.rule !== 'repaired'),
            { rule: 'untranslated', severity: 'error', message: 'left in English; replaced with the approved translation' },
            ...(corrected ? [{ rule: 'repaired', severity: 'suspect' as const, message: `locale rule: ${corrected.notes.join('; ')}` }] : []),
          ],
          reason: 'left in English; the locale already approved a translation of this string',
          text,
          repairedBy: 'memory',
        })
        memoryRepaired += 1
        continue
      }
    }

    if (errors.length > 0 && opts.noAi) {
      verdicts.set(entry.key, { key: entry.key, problem: true, findings, reason: ruleReason(findings), ...base })
      continue
    }
    if (opts.noAi) {
      // A mechanical repair is a settled fix, not an unadjudicated guess, so it
      // alone must not mark the entry as needing a human decision, and nor
      // does a skipped locale rule. The entry still reaches the problems file
      // with the skip on it: reviewFile writes any verdict that carries one.
      const undecided = findings.filter(leavesOpen)
      verdicts.set(entry.key, {
        key: entry.key,
        problem: false,
        ...(undecided.length > 0 ? { needsReview: true } : {}),
        findings,
        reason: ruleReason(findings),
        ...base,
      })
      continue
    }
    // Resolved once per entry, from the same matcher the glossary rule uses, so
    // the prompt states the binding terms instead of making the model ask.
    // A setting the code reads takes no glossary term or memory wording: the
    // translator comment decides its value, and "kapalı" for "off" is exactly
    // the mistake a glossary match would invite.
    const terms = control ? [] : promptTerms(glossaryFor(entry.msgid, ctx, entry.msgidPlural))
    const memory = control ? undefined : opts.tm?.get(key)
    candidates.push({
      id: 0,
      key: entry.key,
      msgid: entry.msgid,
      ...(entry.msgctxt ? { msgctxt: entry.msgctxt } : {}),
      ...(entry.msgidPlural ? { msgidPlural: entry.msgidPlural } : {}),
      msgstr: entry.msgstr,
      comments: entry.comments,
      references: entry.references,
      hints: findings,
      ...(terms.length > 0 ? { glossary: terms } : {}),
      ...(memory ? { memory } : {}),
      ...(errors.length > 0 ? { condemned: findings } : {}),
      ...(repaired ? { repaired: { text: repaired, repairedBy: 'rules' as const } } : {}),
      ...(control ? { control: true } : {}),
    })
  }

  // Both counts read from both places an entry can end up. A run with a model
  // leaves everything undecided in `candidates`; --no-ai decides every entry on
  // the spot and leaves `candidates` empty. Reading suspects from the candidate
  // list alone reported none on a rules-only run, which is the one run whose
  // entire output is what the rules were unsure about.
  const settled = [...verdicts.values()].filter((v) => v.problem).length
  opts.onRules?.({
    flagged: candidates.filter((c) => c.condemned).length + settled,
    settled,
    // An entry whose only hints are a mechanical repair or a skipped locale
    // rule is nobody's open question about the text and does not belong in
    // the count.
    suspects:
      candidates.filter((c) => !c.condemned && c.hints.some(leavesOpen)).length +
      [...verdicts.values()].filter((v) => v.needsReview).length,
    memoryApproved,
    memoryRepaired,
  })

  const adjudicate = opts.adjudicate ?? adjudicateWithAgent

  // Keyed by the whole question the model was asked, not just by what the entry
  // says. The prompt also carries the references, the comments and the rule
  // findings, and the findings depend on every other entry in the same file,
  // so a key covering only the text would serve a verdict formed under one
  // file's evidence for another file's. The hints go in as the prompt renders
  // them, message and all, because a message can be file-derived too:
  // `inconsistent` counts how many ways this file translates the same source,
  // so editing one entry changes another entry's prompt without touching its
  // text or the names of the rules that fired. Taken from automatedChecks, the
  // function the prompt renders them with, so what the prompt withholds (the
  // repair note and a locale rule skipped as a runaway) cannot move the key.
  // auditSrcHash sorts, so the order they fired in cannot turn a hit into a miss.
  const cacheKey = (candidate: AuditCandidate): VerdictKey => ({
    srcHash: auditSrcHash(
      {
        msgid: candidate.msgid,
        ...(candidate.msgctxt ? { msgctxt: candidate.msgctxt } : {}),
        ...(candidate.msgidPlural ? { msgidPlural: candidate.msgidPlural } : {}),
        msgstr: candidate.msgstr,
      },
      {
        references: candidate.references,
        comments: candidate.comments,
        hints: automatedChecks(candidate.hints),
        ...(candidate.memory ? { memory: candidate.memory } : {}),
        ...(candidate.glossary ? { glossary: candidate.glossary.map(glossaryKey) } : {}),
        nplurals: opts.nplurals,
        ...(opts.pluralForms === undefined ? {} : { pluralForms: opts.pluralForms }),
        repaired: candidate.repaired !== undefined,
        ...(opts.promptVariant === undefined ? {} : { promptVariant: opts.promptVariant }),
      },
    ),
    configHash: opts.configHash ?? '',
    locale: opts.locale,
    engine: opts.engine ?? 'claude',
  })

  // An entry already judged under this configuration, in this file's context,
  // is settled, so it never reaches a batch. That is the whole of resume: a
  // first run finds nothing here and does all the work, a resumed one finds
  // most of it, and a re-run after an edit finds everything but the entries
  // that changed.
  const outstanding: AuditCandidate[] = []
  const fromCache: Verdict[] = []
  for (const candidate of candidates) {
    const hit = opts.store?.get(cacheKey(candidate))
    if (!hit) {
      outstanding.push(candidate)
      continue
    }
    const verdict = toVerdict(candidate, { id: 0, ...hit }, ctx, opts.nplurals)
    verdicts.set(candidate.key, verdict)
    fromCache.push(verdict)
  }
  if (fromCache.length > 0) await opts.onCached?.(fromCache)

  const batches = chunkByFile(outstanding, opts.batchSize ?? DEFAULT_BATCH_SIZE)

  // 1-based index of the first batch in the current run of failures, so the
  // breaker can rewind past the whole streak rather than just the last one.
  let streakStart = 0
  let consecutiveFailures = 0

  // `at` is the 0-based index of the first batch that should NOT be trusted.
  // Everything from there on is pending, so its verdicts are dropped rather than
  // returned: an entry counted both as a problem and as still-to-do is counted
  // twice, and the arithmetic that follows goes negative.
  const stopAfter = (at: number, why: StopReason): void => {
    for (const batch of batches.slice(at)) {
      for (const candidate of batch) verdicts.delete(candidate.key)
    }
    opts.onStopped?.({
      lastGood: at,
      pending: batches.slice(at).reduce((n, batch) => n + batch.length, 0),
      ...why,
    })
  }

  for (const [i, rawBatch] of batches.entries()) {
    // Before the batch, never inside it: whatever the previous batch decided has
    // already been persisted by its onBatch, so parking here loses nothing.
    if (opts.control && (await opts.control.gate()) === 'stop') {
      stopAfter(i, { reason: 'operator' })
      break
    }
    // Ids are per batch and 1-based: the model never has to echo a gettext key,
    // whose msgctxt separator does not survive a JSON schema round-trip.
    const batch = rawBatch.map((c, n) => ({ ...c, id: n + 1 }))
    const position = { index: i + 1, of: batches.length, size: batch.length }
    // After the control gate, so a run stopped before its first batch does not
    // wait on a check it has no use for.
    if (i === 0) await opts.beforeBatches?.()
    opts.onBatchStart?.(position)

    const outcome = await runBatch(adjudicate, batch, opts, position.index)

    let problems = 0
    const decided: Verdict[] = []
    for (const [n, candidate] of batch.entries()) {
      const verdict = outcome.results
        ? toVerdict(candidate, outcome.results[n]!, ctx, opts.nplurals)
        : unreviewed(candidate)
      if (verdict.problem) problems += 1
      verdicts.set(candidate.key, verdict)
      // Only what the model actually said, and only when it said something. A
      // failed batch produces `unreviewed` verdicts, and caching those would
      // turn a quota outage into a permanent verdict.
      if (opts.store && outcome.results) {
        const result = outcome.results[n]!
        opts.store.put(cacheKey(candidate), {
          problem: result.problem,
          categories: result.categories,
          reason: result.reason,
          ...(result.fix ? { fix: result.fix } : {}),
        })
      }
      decided.push(verdict)
    }
    await opts.onBatch?.({
      ...position,
      problems,
      verdicts: decided,
      ...(outcome.failed ? { failed: outcome.failed } : {}),
      ...(outcome.attempts.length > 0 ? { attempts: outcome.attempts } : {}),
    })

    if (outcome.failed) {
      if (consecutiveFailures === 0) streakStart = position.index
      consecutiveFailures += 1
      if (consecutiveFailures >= MAX_FAILED_BATCHES) {
        // A stop the person asked for while this batch ran is theirs, though the
        // breaker comes to it first. The streak is rewound all the same.
        const isAsked = opts.control?.state === 'stopping'
        stopAfter(streakStart - 1, isAsked ? { reason: 'operator' } : { reason: 'breaker', failed: consecutiveFailures, error: outcome.failed })
        break
      }
    } else {
      consecutiveFailures = 0
    }
  }

  return opts.entries.map((e) => verdicts.get(e.key)!).filter(Boolean)
}

async function runBatch(
  adjudicate: Adjudicator,
  batch: AuditCandidate[],
  opts: AuditOptions,
  index: number,
): Promise<{ results?: AuditResult[]; failed?: string; attempts: FailedAttempt[] }> {
  // Assembled field by field rather than spread, so that an option meant for
  // the audit never leaks into an agent invocation. The cost is that a new
  // option is silently dropped until it is added here: `provider` was, and
  // every review that recorded `antigravity` spawned `claude`, cached its
  // verdicts under the other agent's key and spent the wrong subscription.
  const agentOpts = {
    locale: opts.locale,
    nplurals: opts.nplurals,
    ...(opts.pluralForms === undefined ? {} : { pluralForms: opts.pluralForms }),
    ...(opts.approved ? { approved: true, glossaryOnly: true } : {}),
    mcpConfigPath: opts.mcpConfigPath ?? '',
    ...(opts.provider ? { provider: opts.provider } : {}),
    ...(opts.bin ? { bin: opts.bin } : {}),
    ...(opts.model ? { model: opts.model } : {}),
    // codex only; the other providers ignore it. Added here or it never
    // reaches the spawn, as `provider` once did not.
    ...(opts.effort ? { effort: opts.effort } : {}),
    ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
  }
  let failed = 'unknown error'
  // Every failure gets the second attempt, including one where the agent ran
  // to completion and refused to answer. 0.12.0 skipped that one on the
  // reasoning that an identical prompt buys an identical refusal, and lost a
  // hundred entries to it within the hour.
  //
  // The reasoning generalised from a single batch that reached for a shell on
  // both attempts, and that batch was provoked by its own content: it wanted
  // to count its entries, which the prompt now states. What is left is an
  // agent that asks for a shell on its first turn, before it has read an
  // entry, on roughly one batch in seven. Nothing about the prompt decides it.
  //
  // A retry is not a replay. Each attempt spawns the CLI afresh, so the second
  // is a new conversation sampled again, and a refusal costs four seconds
  // rather than the minutes a real batch takes. The expensive mistake is
  // skipping it.
  const attempts: FailedAttempt[] = []
  const { onActivity } = opts
  const lookups = onActivity && lookupsOfBatch((count) => onActivity({ index, lookups: count }))
  for (let attempt = 0; attempt < BATCH_ATTEMPTS; attempt++) {
    const started = Date.now()
    try {
      return { results: await adjudicate(batch, { ...agentOpts, ...(lookups === undefined ? {} : { onLookups: lookups() }) }), attempts }
    } catch (err) {
      failed = err instanceof Error ? err.message : String(err)
      attempts.push({ attempt: attempt + 1, reason: failed, ms: Date.now() - started })
    }
  }
  return { failed, attempts }
}

// The one place a candidate genuinely has to become an entry again: judgeFix
// re-runs the rules over the model's proposed text, and the rules read the
// whole entry. Nothing else reconstructs one, so nothing else can look like it
// is feeding context to a hash that would ignore it.
function candidateToEntry(candidate: AuditCandidate): AuditEntry {
  return {
    key: candidate.key,
    msgid: candidate.msgid,
    ...(candidate.msgctxt ? { msgctxt: candidate.msgctxt } : {}),
    ...(candidate.msgidPlural ? { msgidPlural: candidate.msgidPlural } : {}),
    msgstr: candidate.msgstr,
    comments: candidate.comments,
    references: candidate.references,
    fuzzy: false,
  }
}

function toVerdict(candidate: AuditCandidate, result: AuditResult, ctx: RuleContext, nplurals: number): Verdict {
  // A rule error is a mechanical fact. The model was asked for a fix, not for a
  // second opinion, so it cannot clear one.
  const problem = candidate.condemned !== undefined || result.problem

  const aiFindings: Finding[] = result.problem
    ? result.categories.map((category) => ({
        rule: `ai:${category}`,
        severity: 'error' as const,
        message: result.reason,
      }))
    : []
  // A cleared entry keeps the note for a repair the rules already made. Nothing
  // else records that the text in the file is not what was submitted, and an
  // entry with no note at all is invisible to a resume, which would revert it.
  //
  // It keeps a locale rule skipped as a runaway too. The model was never asked
  // about it, so clearing the entry says nothing about it, and the problems
  // file is the one place the maintainer learns which entry the pattern hung
  // on (maintainer ruling 2026-10-16).
  const findings = problem
    ? [...candidate.hints, ...aiFindings]
    : candidate.hints.filter((f) => f.rule === 'repaired' || isSkipFinding(f))

  const base: Verdict = { key: candidate.key, problem, findings, reason: result.reason, ...(candidate.repaired ?? {}) }
  if (!problem || !result.fix) return base

  const verdict = judgeFix({ entry: candidateToEntry(candidate), fix: result.fix, nplurals, ctx })
  // What the fix brought in is checked here, where a verdict becomes a result,
  // and not where the model is asked. That keeps it out of the prompt and so out
  // of the cache key, and a verdict served from the cache comes through this
  // same line and is checked the same way: no cached verdict had to be pruned
  // for the check to apply to it.
  if ('accepted' in verdict) {
    return {
      ...base,
      ...(verdict.suspect ? { findings: [...findings, verdict.suspect] } : {}),
      text: verdict.accepted,
      repairedBy: 'model',
    }
  }
  // Say so rather than dropping it. Silence here looks like the model declined,
  // which is a different thing and hides a real signal about the prompt.
  return { ...base, findings: [...findings, { rule: 'fix-rejected', severity: 'suspect', message: verdict.rejected }] }
}

// A batch we failed to review is never silently approved: a false negative ships a
// bad translation, a false positive costs one retranslation.
function unreviewed(candidate: AuditCandidate): Verdict {
  return {
    key: candidate.key,
    problem: true,
    unreviewed: true,
    findings: [
      ...candidate.hints,
      { rule: 'unreviewed', severity: 'error', message: 'automated review failed for this entry' },
    ],
    reason: 'this entry could not be reviewed automatically and needs a human look',
    ...(candidate.repaired ?? {}),
  }
}
