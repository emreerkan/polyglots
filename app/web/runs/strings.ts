import type { JobInfo, JobKind } from '../../src/serve/api-types.js'
import { findingLabel } from '../../src/rules/names.js'
import { aboutText, numberText } from '../ui/index.js'

const KINDS: Record<JobKind, string> = { review: 'Review', translate: 'Translation', fetch: 'Fetch' }
const ENDED: Partial<Record<JobInfo['state'], string>> = { stopped: 'stopped', failed: 'failed', lost: 'broke off' }

/** "1 string", "1,359 strings". */
export const count = (n: number, one: string, many: string): string => `${numberText(n)} ${n === 1 ? one : many}`

/** "Batch 5 of 14". */
export const batchOf = (n: number, of: number): string => `Batch ${numberText(n)} of ${numberText(of)}`

/** "4 of 14 batches". */
export const batchesDone = (n: number, of: number): string => `${numberText(n)} of ${numberText(of)} batches`

/** "about 6 minutes left". */
export const timeLeft = (ms: number): string => `${aboutText(ms)} left`

/**
 * What to say of the time that is left. The reducers have a guess for the first
 * batch too, from what a string takes on average, and it is far off for a slow
 * agent. A run of one batch is over when there is something to go by.
 */
export const timeNote = (batchesDone: number, batchesTotal: number, remainingMs: number | undefined): string | undefined =>
  batchesDone === 0 ? (batchesTotal > 1 ? strings.estimating : undefined) : remainingMs === undefined ? undefined : timeLeft(remainingMs)

/** What a rule, or a kind of finding of the AI, is called: "Meaning (AI)" for ai:meaning. By its id when nothing names it, as one that a later version has. */
export const ruleName = (id: string): string => findingLabel(id)?.name ?? id

/** What a reply template is called. One that the person has named keeps that name. */
export const templateName = (name: string): string => ({ approved: 'Approved', declined: 'Declined' } as Partial<Record<string, string>>)[name] ?? name

// How many names of parts one sentence has.
const MOST_NAMES = 5

/** "412 bytes", "12 kB", "1.4 MB", in the thousands that the limit of a report counts in. */
export const sizeText = (bytes: number): string =>
  bytes < 1000 ? count(bytes, 'byte', 'bytes') : bytes < 1_000_000 ? `${numberText(Math.ceil(bytes / 1000))} kB` : `${numberText(Math.round(bytes / 100_000) / 10)} MB`

/** The words that belong to every run, whatever it does. */
export const strings = {
  states: { running: 'Running', paused: 'Paused', stopping: 'Stopping', done: 'Finished', stopped: 'Stopped', failed: 'Failed', lost: 'Broke off' },
  elsewhere: 'In a terminal',

  estimating: 'Estimating after the first batch',
  runningFor: (time: string) => `Running for ${time}`,
  runningWithoutPauses: (time: string) => `Running for ${time}, without the pauses`,
  pausedAfter: (time: string) => `Paused after ${time} of work`,
  // After the state of the run in a list.
  lasts: (time: string) => `for ${time}`,
  lasted: (time: string) => `after ${time}`,
  lastSign: (time: string) => `Last sign of life: ${time} ago`,

  lookups: (n: number) => `${count(n, 'lookup', 'lookups')} in the memory and glossary`,

  pause: 'Pause',
  resume: 'Resume',
  stop: 'Stop',
  goOn: 'Go on',
  stopIt: 'Stop it',
  end: 'End it now',
  endTitle: 'End it now?',
  endWhat: 'The batch in progress is lost, with what it has cost. What was finished before it is kept.',
  letItFinish: 'Let it finish',
  stopsItself: 'This run stops by itself',
  stopsItselfWhat: 'It ends after the batch in progress. What was finished is kept.',
  noReason: 'It gave no reason.',
  // By the names of their programs, as a message has them.
  signIn: {
    claude: 'Sign in to Claude in its own app or terminal, then try again.',
    codex: 'Sign in to ChatGPT in its own app or terminal, then try again.',
    agy: 'Sign in to Google Antigravity in its own app or terminal, then try again.',
  },

  notify: 'Notify me when it ends',
  willNotify: 'You get a notification when a run ends and polyglots is not in front.',
  notification: ({ kind, state, title }: JobInfo) => ({
    title: `${KINDS[kind]} ${ENDED[state] ?? 'finished'}`,
    body: state === 'failed' || state === 'lost' ? `${title}\nOpen it to see why.` : title,
  }),

  looking: 'Looking for the file',
  gone: 'The file with the result is not in your folder any more.',
  changed: (at: string) => `This file was changed after this run ended, on ${at}. A later run writes to the same file, so it may not be what this one left.`,
  download: 'Download',
  reveal: 'Show in folder',
  notRevealed: 'The folder could not be opened on this computer.',

  loadingFiles: 'Looking into your folder',
  drop: 'Drop a .po file here',
  dropNote: 'It is copied to your folder.',
  choose: 'Choose a file',
  adding: (name: string) => `Adding ${name}`,
  file: 'File',
  filePlaceholder: 'Type a part of its name',
  fileWhere: (folder: string | undefined) => (folder === undefined ? 'From your folder.' : `From ${folder}.`),
  noFiles: 'There is no .po file in your folder yet.',
  checking: 'Checking…',
  ready: 'Ready',
  held: 'A run works on it',
  unreadable: 'This file cannot be read',
  unchecked: 'Could not be checked',
  noStrings: 'No strings in it',
  strings: (n: number) => count(n, 'string', 'strings'),
  chooseFirst: 'Choose a file first.',
  linkGone: 'The file of this link is not in your folder any more. Choose another, or add it again.',
  isReviewOutput: (name: string) => `${name} was written by a review. Choose the file that was reviewed.`,

  loadingRecent: 'Loading your runs',
  columns: { file: 'File', state: 'State', started: 'Started' },
  elsewhereWhat: 'What runs in a terminal runs outside this window, so it can only be followed and stopped there.',

  latest: 'Latest strings',
  noneYet: 'No string is decided yet.',
  outcomes: { approved: 'Approved', repaired: 'Repaired', flagged: 'Needs you', unreviewed: 'Not reviewed', memory: 'From memory', drafted: 'Translated', fuzzy: 'Fuzzy', skipped: 'Not translated' },
  rulesOf: (rules: readonly string[]) => rules.map(ruleName).join(', '),

  // --- The reply ---
  reply: 'Reply',
  replyTitle: 'Reply to the requester',
  loadingReply: 'Writing the reply',
  template: 'Template',
  requester: 'Requester',
  requesterWhat: 'Their WordPress.org user name, for the greeting. You can leave it empty.',
  message: 'Message for the requester',
  replyWhat: 'HTML, ready to paste into a post in the WordPress.org forum.',
  noLink: {
    user: 'It has no link to your translations, because your WordPress.org user name is not set.',
    project: 'It has no link to your translations, because neither the name of the file nor its header says which WordPress.org project it is from.',
  },
  setUser: 'Set your user name',
  copyReply: 'Copy the reply',
  copyMessage: 'Copy the message',
  noTemplate: 'No reply template for this locale yet.',
  otherLocale: 'Choose this locale in the settings to make one.',
  makeTemplate: 'Make a template',

  // --- The problem report ---
  reportTitle: 'Report this problem?',
  reportWhat: 'polyglots can send a report to its maintainer, to help find the reason. Nothing is sent before you press Send.',
  contact: 'How can the maintainer reach you?',
  contactWhat: 'One line, and it is sent with the report. You can leave it empty.',
  useName: 'Use my WordPress.org name',
  contactTooLong: (most: number) => `At most ${numberText(most)} characters.`,
  sendReport: 'Send',
  seeReport: 'See what is sent',
  declineReport: 'Don’t send',
  reportOff: 'You can turn this question off in the',
  reportOffWhere: 'settings',
  reportDeclined: 'No report is sent.',
  reportAnsweredElsewhere: 'Nothing was sent. The question was answered in another window, or is turned off.',
  sendingReport: 'Sending the report',
  reportSent: 'The report is sent',
  reportNumber: (id: string) => `Thank you. The maintainer has it under ${id}.`,
  reportNotSent: 'The report was not sent',
  reportWhy: (message: string) => `The reason: ${message}.`,
  reportKept: 'It is saved on this computer, in the folder with the logs of polyglots:',
  reportKeptFor: 'It stays there for 14 days. Nothing sends it later by itself.',
  reportLost: 'It could not be saved either.',
  reportUnknown: 'The report may not have arrived',
  reportUnknownWhat: 'polyglots was closed while it was being sent. It is not sent again, so that the maintainer does not get it twice.',
  reportPreview: 'What is sent',
  reportGoneUnread: 'Press Send again.',
  reportGoneRead: 'The report that you have read is gone. A new one can have more in it, so press “See what is sent” first.',
  reportSize: (bytes: number, limit: number) => `This is all of it: ${sizeText(bytes)} when it is compressed. A report can have ${sizeText(limit)}. Keys that polyglots knows are replaced. Look before you send.`,
  // A long run in debug mode has hundreds. The list of the parts marks each.
  reportCut: (names: readonly string[]) => `Shortened or left out to fit the size limit: ${names.slice(0, MOST_NAMES).join(', ')}${names.length > MOST_NAMES ? ` and ${numberText(names.length - MOST_NAMES)} more` : ''}`,
  shortened: (size: string) => `${size}, shortened`,
  leftOut: 'Left out',
  reportParts: 'Parts of the report',
  partName: 'Part',
  partSize: 'Size',
  partRead: 'Read',
  readPart: (name: string) => `Read ${name}`,
  findPart: 'Find a part',
  noSuchPart: 'No part has this in its name.',
  loadingPart: 'Loading this part',
  emptyPart: '(empty)',
  backToParts: 'All parts',
  closeReport: 'Close',
}
