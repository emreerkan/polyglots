// What a run tells whoever watches it: the events of a review and a translate,
// and the summary each ends with.
//
// This file imports nothing. The web interface's page reduces the same events
// with the same reducers, and it is checked with the browser's types: one
// import of a command from here, though erased from the bundle, would bring
// Node's types into that check, and page code that calls `process` would pass
// it and fail in the browser. test/scripts/web-typecheck.test.ts holds that line.
// src/types.ts and src/commands/translate.ts pass these on under their old
// names.

export interface ReviewSummary {
  file: string
  // The locale the run judged against. Carried so the requester message can
  // tell a project's slug from the locale in the export's file name, which is
  // otherwise ambiguous for any slug holding a hyphen.
  locale: string
  // The project on translate.wordpress.org, from the header that a fetched file
  // has: `wp-plugins/woo/dev`. For the link in the requester message, where the
  // file's name says it only until somebody renames it. Absent when it has none.
  projectPath?: string
  // The strings were approved ones, looked at again: there is nobody to answer.
  approved?: true
  total: number
  skipped: number
  reviewed: number
  problems: number
  // Soft findings nothing adjudicated, only possible under --no-ai: reported for
  // a human to glance at rather than written into the problems file.
  needsReview: number
  approvable: number
  unreviewed: number
  // Entries in batches the run never attempted, because it was stopped part way.
  // Kept apart from `unreviewed`, which means a batch that was attempted and
  // failed, and excluded from `approvable`: nothing looked at these, so nothing
  // may invite the user to bulk-approve them.
  pending: number
  // Why the run gave up by itself, in a line. Then `pending` is what it left,
  // and it ends as failed. Absent for one the person stopped.
  failed?: string
  // Entries that carry a correction, whether the rules or the model made it. The
  // rest still need a human to write something.
  repaired: number
  // How many entries the output file holds. Reported rather than derived, because
  // `problems - repaired` is not it: an entry whose only fault was whitespace is
  // written out too, and it counts as neither a problem nor a soft finding.
  written: number
  byRule: Record<string, number>
  // The same findings folded into the handful of groups the requester message
  // names, counted over the repaired entries and once per entry per group.
  // Deliberately not derivable from `byRule`: that counts a rule firing, so an
  // entry both a rule and the model caught appears in it twice, and summing it
  // per group can exceed the number of entries actually fixed.
  byGroup: Record<string, number>
  problemsFile?: string
  // Locale rules given up on because a regex ran past the sandbox's budget, by
  // note or text. Absent when none was, so every other summary reads as before.
  skippedRules?: string[]
}

/**
 * One entry as its batch lands, for the run screens' list of recent entries.
 *
 * `msgid` is shortened for display (see shortMsgid) and is never the key: the
 * key carries the msgctxt glued on with a control character, which a terminal
 * renders as nothing at all. Nothing here reaches a prompt or a cache key.
 */
export type ReviewEntryOutcome = 'approved' | 'flagged' | 'repaired' | 'unreviewed'

export interface ReviewEntry {
  key: string
  msgid: string
  outcome: ReviewEntryOutcome
  // The rules that fired on it, and the categories the model named. Absent
  // rather than empty on an entry nothing fired on.
  rules?: string[]
  // For the web interface, which shows the strings themselves; the terminal
  // screens read none of these. Catalogue text on one line, cut when it is very
  // long, and the first form of a plural. Optional, so an event from before
  // there were any still reads.
  //
  // The translation as it stands after the review.
  text?: string
  // What was submitted, on an entry that was repaired. Absent when the two are
  // the same on one line, as when only a space at the end went. Compared before
  // the cut, so when only the part that is cut off differs, `was` is there and
  // reads the same as `text`.
  was?: string
  // Why the entry needs the person: what was found, or that it could not be reviewed.
  reason?: string
}

export type ReviewEvent =
  // `project` is the name in the file's header, and `reviewer` the words of the
  // command's own header: "rules only", or the provider with its model.
  // `locale` is what the run judges against, which the summary has too but only
  // at the end: the page gives the strings their language while they come. All
  // three are for the web interface, and optional like the texts of a
  // ReviewEntry.
  | { type: 'start'; file: string; total: number; reviewable: number; project?: string; reviewer?: string; locale?: string }
  // Every entry a batch decided, emitted once per batch just before its
  // batch-done or batch-failed. Per batch rather than per entry, so a
  // seven-thousand-entry run is a few hundred events, not seven thousand. The
  // CLI reporter ignores it: the line it prints is the same with or without.
  | { type: 'entries'; index: number; entries: ReviewEntry[] }
  // What a previous run already judged, inherited from the job store before the
  // first batch. Resume is per entry, so without this a resumed run looks
  // exactly like a cold one: the same header, and a bar counting from zero out
  // of however many batches are left. `batches` is what those entries would
  // have cost at this run's batch size, which is what makes them comparable
  // with the batches still to run.
  // `problems` is how many of them are problems, as in a batch-done.
  | { type: 'cached'; entries: number; batches: number; problems?: number }
  // memoryApproved and memoryRepaired are what the memory settled without a
  // model: approved word for word, or left in English where it held the
  // approved text. Optional so an event recorded before there was a count
  // still reads.
  // memoryNotTrusted says the locale's rules file has the memory settle nothing,
  // so two zeros are the setting at work and not an empty memory.
  // `flagged` is what the rules condemned, and most of that still goes to the
  // model for a fix, so it comes again in the problems of its batch. `settled` is
  // the part of it that does not.
  | { type: 'rules-done'; flagged: number; suspects: number; settled?: number; memoryApproved?: number; memoryRepaired?: number; memoryNotTrusted?: true }
  // `at` lets a pure reducer measure how long each batch took, which is what the
  // remaining-time estimate is built from.
  | { type: 'batch-start'; index: number; of: number; size: number; at: number }
  | Activity
  | { type: 'batch-done'; index: number; problems: number; at: number }
  | { type: 'batch-failed'; index: number; size: number; reason: string; at: number }
  | { type: 'written'; file: string }
  // Emitted when the output file from a previous run still carries the
  // FORMAT=2-era marker: nothing reads it back any more, so the run is
  // starting from the top and this is the only way anyone would know.
  | { type: 'marker-ignored'; file: string }
  // Emitted by whichever surface owns the keyboard, not by the run itself, so a
  // progress line can say it is parked rather than wedged.
  //
  // All three are intents rather than facts. The run acts on them only at a
  // batch boundary, so between the keypress and the boundary the batch in
  // flight carries on and the bar does not move. On a hundred-entry batch that
  // is minutes of a screen that looks identical to one that dropped the key.
  //
  // `cause` says whose intent a stop is. `refused`: the batch stops itself,
  // because the agent is signed out or out of quota, which the `error` event
  // before it says. The person has asked for nothing then, and must not be told
  // that they did. `failed`: the run gave up after several failed batches in a
  // row, and `message` says so. It comes from the run itself, right before its
  // end, and in a batch of files it is about its own file alone. Absent, or
  // `asked`, it is the person's own.
  | { type: 'paused'; at: number }
  | { type: 'resumed'; at: number }
  | Stopping
  | { type: 'done'; summary: ReviewSummary }

/**
 * How often the agent has looked something up in the memory, the glossary or
 * on WordPress.org since the batch began. Every two seconds at the most, and
 * only when it is another number. For the web interface: the terminal has a
 * clock that moves, and leaves it out. Absent with an agent that does not look
 * anything up, as a local model does not.
 */
export type Activity = { type: 'activity'; index: number; lookups: number; at: number }

/** `message` comes with the cause `failed`. */
export type Stopping = { type: 'stopping'; at: number; cause?: 'asked' | 'refused' | 'failed'; message?: string }

/**
 * How many batches of a review fail in a row before it gives up. It takes all of
 * them back then, so that their entries are left to do and are no problems.
 *
 * Each batch already retries once on its own, so this many in a row is six
 * failed calls: past any transient blip and into something systemic, almost
 * always an exhausted quota. Grinding on from here costs two process spawns per
 * remaining batch and flags every entry it touches as needing a human look, for
 * a reason that has nothing to do with the translations.
 *
 * Here and not in the audit, because whoever counts the problems of a review
 * while it runs has to know when the failed ones are taken back.
 */
export const MAX_FAILED_BATCHES = 3

/** Whether a stop is the person's own, and not what the run or its batch does by itself. */
export const isAsked = ({ cause }: { cause?: unknown }): boolean => cause === undefined || cause === 'asked'

/** Which of a translate batch's two long calls is running. */
export type BatchPhase = 'drafting' | 'reviewing'

/**
 * One entry as it lands, for the run screen's list of recent entries.
 *
 * `memory` and `drafted` are written as they stand; `fuzzy` is written for a
 * human to confirm, and `from` says whether the memory offered more than one
 * approved wording or the reviewer doubted the engine's draft. `skipped` is a
 * batch that failed and left the entry as it was. `msgid` is shortened for
 * display, as in review's ReviewEntry.
 */
export type TranslateEntryOutcome = 'memory' | 'drafted' | 'fuzzy' | 'skipped'

export interface TranslateEntry {
  key: string
  msgid: string
  outcome: TranslateEntryOutcome
  from?: 'memory' | 'engine'
  // For the web interface, as in a ReviewEntry: the translation that was
  // written, and why one is fuzzy. Absent for a skipped entry.
  text?: string
  reason?: string
}

export type TranslateEvent =
  // `project` and `locale` as in a review's start.
  | { type: 'start'; file: string; total: number; pending: number; project?: string; locale?: string }
  | { type: 'tm-hit'; count: number }
  // What the memory filled (right after tm-hit, without `index`) or what one
  // batch drafted or skipped (just before its batch-done or batch-skipped).
  // Once per batch, never per entry, and ignored by the CLI reporter.
  | { type: 'entries'; index?: number; entries: TranslateEntry[] }
  // `at` on the batch boundaries is what the remaining-time estimate is built
  // from; see the review events, which carry it for the same reason.
  | { type: 'batch-start'; index: number; of: number; size: number; at: number }
  // Emitted between the two long calls in a batch. The bar cannot move inside a
  // batch, so this and the elapsed clock are the only signs the run is alive.
  | { type: 'batch-phase'; index: number; phase: BatchPhase; at: number }
  | Activity
  | { type: 'batch-done'; index: number; translated: number; fuzzy: number; at: number }
  | { type: 'batch-skipped'; index: number; size: number; reason: string; at: number }
  | { type: 'warning'; message: string }
  | { type: 'saved' }
  // Intents, not facts: acted on at the next batch boundary. See the review
  // events, which carry the same three for the same reason, and `cause` too.
  | { type: 'paused'; at: number }
  | { type: 'resumed'; at: number }
  | Stopping
  | { type: 'done'; summary: TranslateSummary }

export interface TranslateSummary {
  file: string
  total: number
  pending: number
  fromTm: number
  translated: number
  fuzzy: number
  // The memory's fills written fuzzy, a part of fromTm as `fuzzy` is of
  // `translated`. Kept apart rather than added into `fuzzy`, which the run
  // history subtracts from `translated` for what was approvable. Absent when
  // none was, so a run without them reads as it always has.
  fromTmFuzzy?: number
  skipped: number
  // Entries whose draft was a memory match the reviewer then judged, a part of
  // `translated`. Only for a locale whose rules file says its existing
  // translations are to be reviewed, and absent when there was none: it says
  // why such a run asks the model about strings the memory holds.
  draftsFromTm?: number
  // Entries left as they were because nothing was asked to draft them: set
  // only by --draft-engine none, which fills from the memory alone. Absent on
  // every other run, so their summaries read exactly as before.
  untranslated?: number
  // Entries a locale rule's fix pattern changed. Absent when none did, so a run
  // on a locale without fixes reports exactly what it always has.
  fixedByRules?: number
  // Locale rules given up on because a regex ran past the sandbox's budget.
  // Absent when none was.
  skippedRules?: string[]
  // Where the person's stop ended it.
  stopped?: string
  // Why it gave up by itself, in a line: a limit of the draft engine, or several
  // failed batches in a row. It ends as failed then, and has no `stopped`.
  failed?: string
}
