import { count, timeLeft } from '../../runs/index.js'
import { numberText } from '../../ui/index.js'

const entryCount = (n: number): string => count(n, 'string', 'strings')

export const strings = {
  title: 'Review',

  // --- Choosing a file ---
  what: 'Checks the translations in a .po file, repairs what it can, and writes the reply.',
  address: 'Address on translate.wordpress.org',
  addressWhat: 'Instead of a file: what waits for a review in this project is fetched first.',
  fetchIt: 'Fetch it',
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
  noRecent: 'No review yet.',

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
  left: timeLeft,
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
  decided: (n: number, of: number) => `${numberText(n)} of ${numberText(of)}`,
  notReviewed: 'Not reviewed',
  batchFailed: (batch: number, size: number, reason: string) => `Batch ${numberText(batch)} failed (${entryCount(size)}): ${reason}`,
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
}
