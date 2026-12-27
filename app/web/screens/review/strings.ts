import { numberText } from '../../ui/index.js'

const count = (n: number, one: string, many: string): string => `${numberText(n)} ${n === 1 ? one : many}`
const entryCount = (n: number): string => count(n, 'string', 'strings')

/** "about 6 minutes", "about 1 hour and 5 minutes". */
function about(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return 'less than a minute'
  if (minutes < 60) return `about ${count(minutes, 'minute', 'minutes')}`
  const rest = minutes % 60
  return `about ${count(Math.floor(minutes / 60), 'hour', 'hours')}${rest === 0 ? '' : ` and ${count(rest, 'minute', 'minutes')}`}`
}

export const strings = {
  title: 'Review',

  // --- Choosing a file ---
  what: 'Checks the translations in a .po file, repairs what it can, and writes the reply.',
  loadingFiles: 'Looking into your folder',
  drop: 'Drop a .po file here',
  dropNote: 'It is copied to your folder.',
  choose: 'Choose a file',
  adding: (name: string) => `Adding ${name}`,
  file: 'File',
  filePlaceholder: 'Type a part of its name',
  fileWhere: (folder: string | undefined) => (folder === undefined ? 'From your folder.' : `From ${folder}.`),
  noFiles: 'There is no .po file in your folder yet.',
  chooseFirst: 'Choose a file first.',
  linkGone: 'The file of this link is not in your folder any more. Choose another, or add it again.',
  isReviewOutput: (name: string) => `${name} was written by a review. Choose the file that was reviewed.`,
  address: 'Address on translate.wordpress.org',
  addressSoon: 'Comes with Fetch.',
  rulesOnly: 'Rules only',
  rulesOnlyWhat: (reviewer: string) => `Fast. ${reviewer} is not asked.`,
  rulesOnlyAlways: 'No AI reviewer is set up, so only the rules are checked.',
  reviewers: { claude: 'Claude', antigravity: 'Google', codex: 'ChatGPT', local: 'The local model', none: 'An AI' },
  fresh: 'From the start',
  freshWhat: 'Forgets what an earlier review of this file has judged. Leave it off to go on from there.',
  start: 'Start the review',
  problemTitle: 'Something is wrong with your settings',
  noLocale: 'No locale yet',
  noLocaleWhat: 'polyglots takes it from the file, where the file names one.',
  setUp: 'Set up',

  // --- The reviews of before ---
  recent: 'Recent reviews',
  loadingRecent: 'Loading your reviews',
  noRecent: 'No review yet.',
  columns: { file: 'File', state: 'State', started: 'Started' },
  elsewhereWhat: 'What runs in a terminal runs outside this window, so it can only be followed and stopped there.',

  // --- A review that goes on ---
  loading: 'Loading the review',
  notFound: 'There is no such review',
  notFoundWhy: 'A review is kept for two weeks after it ends.',
  reviewAFile: 'Review a file',
  size: entryCount,
  starting: 'Starting',
  startingAgain: 'Starting where the last review stopped',
  checkingRules: 'Checking the rules',
  batchOf: (n: number, of: number) => `Batch ${numberText(n)} of ${numberText(of)}`,
  pausedAfter: (n: number, of: number) => `Paused after batch ${numberText(n)} of ${numberText(of)}`,
  batchesDone: (n: number, of: number) => `${numberText(n)} of ${numberText(of)} batches`,
  left: (ms: number) => `${about(ms)} left`,
  pausedFirst: 'Paused before the first batch',
  willPauseFirst: 'pauses before the first batch',
  willPause: 'pauses after this batch',
  willStop: 'stops after this batch',
  stopping: 'stops now',
  approved: 'approved',
  repaired: 'repaired',
  needYou: 'need you',
  fromMemory: 'settled from memory',
  rules: (wrong: number, unsure: number) => `The rules found ${numberText(wrong)} wrong and ${numberText(unsure)} to look at.`,
  resumed: (n: number) => `${entryCount(n)} ${n === 1 ? 'was' : 'were'} judged in an earlier review.`,
  memoryNotTrusted: 'Your locale rules say not to trust the memory, so nothing was settled from it.',
  stopTitle: 'Stop this review?',
  stopWhat: 'The batch that runs now is finished first. What is reviewed is kept, and the next review of this file goes on from there.',
  latest: 'Latest strings',
  noneYet: 'No string is decided yet.',
  decided: (n: number, of: number) => `${numberText(n)} of ${numberText(of)}`,
  outcomes: { approved: 'Approved', repaired: 'Repaired', flagged: 'Needs you', unreviewed: 'Not reviewed' },
  notReviewed: 'Not reviewed',
  batchFailed: (batch: number, size: number, reason: string) => `Batch ${numberText(batch)} failed (${entryCount(size)}): ${reason}`,
  // The rules by their names, as the rules file of the locale has them.
  rulesOf: (rules: readonly string[]) => rules.join(', '),
  markerIgnored: 'The unfinished review in your folder is from an earlier version, so this one begins from the start.',

  // --- A review that is over ---
  result: 'Result',
  soFar: 'What was done',
  finished: 'The review is finished',
  found: (rules: ReadonlyArray<readonly [string, number]>) => `What was found: ${rules.map(([rule, n]) => `${rule} ${numberText(n)}`).join(' · ')}`,
  nothingFlagged: 'Nothing was flagged. The whole file can be approved.',
  inFile: 'What was repaired and what needs you is in the file below.',
  canBeApproved: 'can be approved',
  notTranslated: 'not translated yet',
  guesses: (n: number) =>
    n === 1
      ? '1 of them is a guess of the rules that no AI has judged. Review the file without “Rules only” to have it decided.'
      : `${numberText(n)} of them are guesses of the rules that no AI has judged. Review the file without “Rules only” to have them decided.`,
  unreviewed: (n: number) => `${entryCount(n)} could not be reviewed. Review the file again to try ${n === 1 ? 'it' : 'them'} once more.`,
  skippedRule: (rule: string) => `A rule of your locale took too long and was left out: ${rule}`,
  another: 'Review another file',
  again: 'Review it again',
  tryAgain: 'Try it again',
  gone: (name: string) => `${name} is not in your folder any more. Add it again to review it.`,

  stopped: 'The review was stopped',
  gaveUp: 'The review stopped by itself',
  gaveUpWhy: 'It stopped because several batches in a row failed. The reasons are below.',
  pending: (n: number) => `${entryCount(n)} ${n === 1 ? 'is' : 'are'} not reviewed.`,
  kept: 'What was done is kept.',
  goesOn: 'Review it again to go on from there.',
  failed: 'The review failed',
  noReason: 'It gave no reason.',
  putRight: 'Put right what it says, and try it again.',
  tryOnceMore: 'Try it again.',
  lost: 'The review broke off',
  lostWhy: 'It ended without a last word, as when the computer was turned off. The file with what was done may still be in your folder.',
  lostNext: 'Try it again to go on from there.',

  // --- The reply ---
  reply: 'Reply',
  replyTitle: 'Reply to the requester',
  loadingReply: 'Writing the reply',
  template: 'Template',
  requester: 'Requester',
  requesterWhat: 'Their WordPress.org user name, for the greeting. You can leave it empty.',
  message: 'Message for the requester',
  replyWhat: 'The source of a post for the WordPress.org forum.',
  copyReply: 'Copy the reply',
  copyMessage: 'Copy the message',
  // For the Settings workstream: when templates can be made in the settings,
  // say so here and lead there. Until then there is no way in this window.
  noTemplate: 'No reply template for this locale yet.',
}
