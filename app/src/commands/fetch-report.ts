import { buildPairReport, buildReport, noLinkReason, pluginPart, type NoLinkReason } from '../review/message.js'
import type { Locale, ReviewSummary } from '../types.js'
import { isPathType, STATUS_WORDS, type FetchStatus } from '../wporg/projects.js'
import type { ProjectOutcome } from './batch.js'
import type { Fetched, Resolution } from './fetch.js'
import type { TranslateSummary } from './translate.js'
import { fuzzyTotal } from './translate-counts.js'

export type BatchSummary = ReviewSummary | TranslateSummary

// How one line of input ended. Every line ends in exactly one of these, so the
// tally always adds up to the list that was given.
export interface ProjectEnd {
  tally: 'done' | 'failed' | 'skipped' | 'stopped'
  detail: string
  // The requester message of a finished review, when it repaired anything.
  message?: string
  // What a reply template needs from a finished review: the locale whose
  // templates fill it, and the counts its {zero|some} choice reads. Absent on
  // a stopped review, which gets no reply for the reason renderReply gives, and
  // on one of approved strings, which has nobody to reply to.
  review?: ReviewedEnd
  // Set when a provider refusal stopped this line: stopped, because no run
  // failed, but the command still did not do what was asked and needs the
  // person to sign in or wait, so the batch exits as an error does.
  refused?: true
  // The run gave up by itself. It failed, and still has a rest to carry on with.
  gaveUp?: true
}

export interface ReviewedEnd {
  locale: Locale
  repaired: number
  // needsReview plus unreviewed: what the run left for the reviewer.
  flagged: number
  // The reviewed file and its repairs by report group, kept so a plugin's
  // code and readme can be written up together after the batch (replyUnits).
  file: string
  // The project in the file's header, as a ReviewSummary has it.
  projectPath?: string
  byGroup: Record<string, number>
}

/** `gaveUp` is how many of the failed ones gave up by themselves. Absent when none did. */
export type Tally = Record<ProjectEnd['tally'], number> & { gaveUp?: number }

export function describeResolution(r: Resolution, status: FetchStatus): string {
  if (r.state === 'ready') {
    const where = isPathType(r.type) ? 'project' : r.type === 'wp-themes' ? 'theme' : `plugin ${r.branch ?? ''}`.trim()
    return `${where}, ${r.count} ${STATUS_WORDS[status]}`
  }
  if (r.state === 'not-found') return 'not found'
  if (r.state === 'unreachable') return `could not check: ${r.reason}`
  return r.reason
}

// One line of the list once checked. A plugin's readme is checked with its
// code, from the same page, so it is named on the plugin's line. The parts of
// core are named on the line of the release that brought them.
export function describeChecked(results: Resolution[], status: FetchStatus): string {
  const [code, readme] = results
  const line = code === undefined ? '' : describeResolution(code, status)
  if (code !== undefined && code.input.startsWith('wp/')) {
    const parts = results.slice(1).map((r) => {
      const name = r.input.slice(code.input.length + 1)
      return r.state === 'ready' ? `${name}, ${r.count} ${STATUS_WORDS[status]}` : `${name}, ${describeResolution(r, status)}`
    })
    return [line, ...parts].join(' + ')
  }
  return readme?.state === 'ready' ? `${line} + readme, ${readme.count} ${STATUS_WORDS[status]}` : line
}

export function describeDownload(f: Fetched): string {
  if (f.state === 'failed') return `failed: ${f.reason}`
  return f.state === 'fetched' ? 'saved' : 'kept, already on disk'
}

/**
 * The end of a line that never reached a job: nothing to do, or no such project.
 * An outage is a failure to check rather than an absence, so it is never
 * skipped; the person has to know that line still has work behind it.
 */
export function endOfResolution(r: Resolution, status: FetchStatus): ProjectEnd | undefined {
  if (r.state === 'empty' || r.state === 'not-found') return { tally: 'skipped', detail: describeResolution(r, status) }
  if (r.state === 'unreachable') return { tally: 'failed', detail: describeResolution(r, status) }
  return undefined
}

/** A run that gave up by itself: a failure, but one that goes on where it ended. */
const gaveUpEnd = (counts: string, why: string): ProjectEnd => ({
  tally: 'failed',
  detail: `${counts}: ${why}${/[.!?\u2026]$/.test(why) ? '' : '.'} Run it again to carry on.`,
  gaveUp: true,
})

export function endOfJob(outcome: ProjectOutcome<BatchSummary>, wporgUsername: string): ProjectEnd {
  if (outcome.state === 'failed') return { tally: 'failed', detail: outcome.reason }
  if (outcome.state === 'stopped') {
    return outcome.reason === undefined ? { tally: 'stopped', detail: 'not started' } : { tally: 'stopped', detail: outcome.reason, refused: true }
  }
  const s = outcome.summary
  if ('reviewed' in s) {
    const flagged = s.problems + s.needsReview
    // A batch given up leaves its entries unreviewed and the file still done,
    // so without this the table showed a green done beside an offer that
    // said a batch had failed. Shown on a stopped line too: a run stopped
    // after a batch was given up has both to say. Worded after the batches
    // rather than as "unreviewed", which beside "not reviewed yet" read as
    // two names for one set; only a failed batch makes these (audit.ts).
    const unreviewed = s.unreviewed > 0 ? `, ${s.unreviewed} in failed batches` : ''
    const counts = `${s.reviewed} reviewed, ${flagged} flagged, ${s.repaired} repaired${unreviewed}`
    // A review stopped part way returns normally with entries still pending.
    // Calling that done would read like a finished review in the table.
    if (s.failed !== undefined) return gaveUpEnd(`${counts}, ${s.pending} not reviewed yet`, s.failed)
    if (s.pending > 0) return { tally: 'stopped', detail: `${counts}, ${s.pending} not reviewed yet` }
    const written = s.problemsFile ? `, wrote ${s.problemsFile}` : ''
    // Nobody asked for the review of an approved string, so there is no one to
    // answer: no message, and nothing for a reply template to fill.
    if (s.approved) return { tally: 'done', detail: `${counts}${written}` }
    const message = buildReport(s, wporgUsername)
    return {
      tally: 'done',
      detail: `${counts}${written}`,
      ...(message ? { message } : {}),
      review: { locale: s.locale, repaired: s.repaired, flagged: s.needsReview + s.unreviewed, file: s.file, ...(s.projectPath === undefined ? {} : { projectPath: s.projectPath }), byGroup: s.byGroup },
    }
  }
  const fixed = s.fixedByRules === undefined ? '' : `, ${s.fixedByRules} fixed by locale rules`
  // The entries of a batch given up, for the same reason and in the same
  // words as a review's above.
  const skipped = s.skipped > 0 ? `, ${s.skipped} in failed batches` : ''
  const counts = `${s.translated} translated, ${fuzzyTotal(s)} fuzzy, ${s.fromTm} from TM${fixed}${skipped}`
  if (s.failed !== undefined) return gaveUpEnd(counts, s.failed)
  return s.stopped ? { tally: 'stopped', detail: `${counts}, stopped: ${s.stopped}` } : { tally: 'done', detail: counts }
}

// Said whenever wp.org refuses and the fetch backs off. A wait of up to two
// minutes with nothing on screen reads as a hang, and a hang gets killed.
export function waitNotice(ms: number): string {
  return `translate.wordpress.org asked to slow down; waiting ${Math.round(ms / 1000)}s before trying again.`
}

export function tallyOf(ends: ProjectEnd[]): Tally {
  const tally: Tally = { done: 0, failed: 0, skipped: 0, stopped: 0 }
  for (const end of ends) tally[end.tally] += 1
  const gaveUp = ends.filter((end) => end.gaveUp).length
  if (gaveUp > 0) tally.gaveUp = gaveUp
  return tally
}

export const CARRY_ON = 'Run the same list again to carry on.'

/** Whether the same list, run again, goes on where this one ended. A file that failed otherwise only fails again. */
export const hasRest = (t: Tally): boolean => t.stopped > 0 || (t.gaveUp ?? 0) > 0

export function tallyLine(t: Tally): string {
  return (
    `${t.done} done, ${t.failed} failed, ${t.skipped} skipped` +
    (t.stopped > 0 ? `, ${t.stopped} stopped.` : '.') +
    (hasRest(t) ? ` ${CARRY_ON}` : '')
  )
}

/**
 * What a batch has to post back: one unit per finished review, except that a
 * plugin's code and its readme reviewed in the same batch make one unit. They
 * answer one request from one requester, who should get one reply rather
 * than two the reviewer has to merge by hand.
 *
 * A pair is exactly one code file and exactly one readme of the same slug in
 * the same locale. Two code files (dev and stable) make it unclear which one
 * the readme belongs with, so none of them pair and each keeps its own
 * message. Only finished reviews carry `review`, so a stopped or failed half
 * never pairs, as it never gets a reply of its own either.
 *
 * In table order, a pair at the place of its first row, with its inputs in
 * table order.
 */
export interface ReplyUnit {
  inputs: string[]
  message?: string
  // Why a link is not in the message, when it should have one or two.
  noLink?: NoLinkReason
  review?: ReviewedEnd
}

export function replyUnits(rows: Array<{ input: string; end: ProjectEnd }>, wporgUsername: string): ReplyUnit[] {
  const keyOf = (r: ReviewedEnd) => {
    const part = pluginPart(r.file, r.locale, r.projectPath)
    return part === undefined ? undefined : { key: `${part.slug}\0${r.locale}`, part: part.part }
  }
  const halves = new Map<string, { code: number[]; readme: number[] }>()
  rows.forEach(({ end }, i) => {
    const at = end.review === undefined ? undefined : keyOf(end.review)
    if (at === undefined) return
    const entry = halves.get(at.key) ?? { code: [], readme: [] }
    entry[at.part].push(i)
    halves.set(at.key, entry)
  })
  const partnerOf = new Map<number, number>()
  for (const { code, readme } of halves.values()) {
    if (code.length !== 1 || readme.length !== 1) continue
    partnerOf.set(code[0]!, readme[0]!)
    partnerOf.set(readme[0]!, code[0]!)
  }

  // Of a pair, either half can lack its own.
  const linkless = (...reviews: ReviewedEnd[]): { noLink?: NoLinkReason } => {
    const reason = reviews.map((r) => noLinkReason(r, wporgUsername)).find((one) => one !== undefined)
    return reason === undefined ? {} : { noLink: reason }
  }

  const units: ReplyUnit[] = []
  rows.forEach(({ input, end }, i) => {
    const partner = partnerOf.get(i)
    if (partner === undefined) {
      if (end.review !== undefined || end.message) {
        units.push({ inputs: [input], ...(end.message ? { message: end.message } : {}), ...(end.message && end.review ? linkless(end.review) : {}), ...(end.review ? { review: end.review } : {}) })
      }
      return
    }
    // The pair is written once, at whichever of its rows comes first.
    if (partner < i) return
    const a = end.review!
    const b = rows[partner]!.end.review!
    const message = buildPairReport(a, b, wporgUsername)
    const byGroup: Record<string, number> = { ...a.byGroup }
    for (const [key, n] of Object.entries(b.byGroup)) byGroup[key] = (byGroup[key] ?? 0) + n
    units.push({
      inputs: [input, rows[partner]!.input],
      ...(message ? { message } : {}),
      ...linkless(a, b),
      review: { locale: a.locale, file: keyOf(a)!.part === 'code' ? a.file : b.file, repaired: a.repaired + b.repaired, flagged: a.flagged + b.flagged, byGroup },
    })
  })
  return units
}
