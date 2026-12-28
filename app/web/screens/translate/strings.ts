import type { DraftEngineId, DraftEngines } from '../../../src/serve/api-types.js'
import { batchesDone, batchOf, count } from '../../runs/index.js'
import { numberText } from '../../ui/index.js'

const stringCount = (n: number): string => count(n, 'string', 'strings')

export const strings = {
  title: 'Translate',

  // --- Choosing a file ---
  what: 'Translates what is missing in a .po file, and writes it into the file.',
  problemTitle: 'Something is wrong with your settings',
  noLocale: 'No locale yet',
  noLocaleWhat: 'polyglots takes it from the file, where the file names one.',
  setUp: 'Set up',
  mode: 'What to translate',
  pending: 'What is missing',
  pendingWhat: 'The empty strings and the fuzzy ones.',
  all: 'Everything',
  allWhat: 'What is translated already, too.',
  overwritesFuzzy: 'Fuzzy strings are written over',
  overwritesFuzzyWhat: 'Each fuzzy string gets a new translation in the place of its text, also where somebody has corrected that text. Take the fuzzy mark off a string that is to stay as it is.',
  overwritesAll: 'Every translation in the file is written over',
  overwritesAllWhat: 'Nothing that is translated now stays, whoever wrote it.',
  isCopy: 'A file that you add here is copied to your folder first. The one that you have elsewhere stays as it is.',
  fresh: 'From the start',
  freshWhat: 'Asks again for what was translated before. Leave it off to use those answers, which cost nothing.',
  start: 'Start the translation',

  // --- Machine translation ---
  engine: 'Machine translation',
  loadingEngines: 'Looking for what can translate',
  engines: { deepl: 'DeepL', openai: 'OpenAI', local: 'A local model', none: 'Only the translation memory' } satisfies Record<DraftEngineId, string>,
  localModel: (model: string) => model,
  noneWhat: 'What the memory does not have stays empty. No AI is asked.',
  needs: {
    key: 'It needs an API key first.',
    model: 'It needs a model first.',
    program: 'The program for local models does not answer. Start it, or choose another.',
  } satisfies Record<NonNullable<DraftEngines['engines'][number]['needs']>, string>,
  toSettings: 'Open the settings',
  reviewedBy: (reviewer: string) => `${reviewer} reviews every draft before it is written.`,
  reviewedByNone: 'No review AI is set up, so every draft is written as fuzzy, for you to check.',
  reviewers: { claude: 'Claude', antigravity: 'Google', codex: 'ChatGPT', local: 'The local model' },

  // --- The translations of before ---
  recent: 'Recent translations',
  noRecent: 'No translation yet.',

  // --- One that goes on ---
  loading: 'Loading the translation',
  notFound: 'There is no such translation',
  notFoundWhy: 'A translation is kept for two weeks after it ends.',
  translateAFile: 'Translate a file',
  size: (pending: number, total: number) => `${numberText(pending)} of ${stringCount(total)} to translate`,
  starting: 'Starting',
  fromMemoryFirst: 'Looking into the translation memory',
  batchOf,
  batchesDone,
  pausedAfter: (n: number, of: number) => `Paused after batch ${numberText(n)} of ${numberText(of)}`,
  pausedFirst: 'Paused before the first batch',
  phases: { drafting: 'writes the drafts', reviewing: 'reviews the drafts' },
  willPause: 'pauses after this batch',
  willStop: 'stops after this batch',
  stopping: 'stops now',
  translated: 'translated',
  fuzzy: 'fuzzy',
  fromMemory: 'from memory',
  skipped: 'not translated',
  stopTitle: 'Stop this translation?',
  stopWhat: 'The batch that runs now is finished first. What is translated is in the file, and the next translation of it goes on from there.',
  decided: (n: number, of: number) => `${numberText(n)} of ${numberText(of)}`,
  notTranslated: 'Not translated',
  batchSkipped: (batch: number, size: number, reason: string) => `Batch ${numberText(batch)} failed (${stringCount(size)}): ${reason}`,

  // --- One that is over ---
  result: 'Result',
  soFar: 'What was done',
  finished: 'The translation is finished',
  inFile: 'The translations are in the file below.',
  nothingToDo: 'Nothing in this file had to be translated.',
  checkFuzzy: (n: number) => `${stringCount(n)} ${n === 1 ? 'is' : 'are'} fuzzy, for you to check.`,
  untranslated: (n: number) => `${stringCount(n)} ${n === 1 ? 'is' : 'are'} still empty, as the memory has nothing for ${n === 1 ? 'it' : 'them'}.`,
  someSkipped: (n: number) => `${stringCount(n)} could not be translated. Translate the file again to try ${n === 1 ? 'it' : 'them'} once more.`,
  skippedRule: (rule: string) => `A rule of your locale took too long and was left out: ${rule}`,
  another: 'Translate another file',
  again: 'Go on with it',
  tryAgain: 'Try it again',
  gone: (name: string) => `${name} is not in your folder any more. Add it again to translate it.`,
  stopped: 'The translation was stopped',
  gaveUp: 'The translation stopped by itself',
  kept: 'What was translated is in the file.',
  failed: 'The translation failed',
  noReason: 'It gave no reason.',
  putRight: 'Put right what it says, and try it again.',
  tryOnceMore: 'Try it again.',
  lost: 'The translation broke off',
  lostWhy: 'It ended without a last word, as when the computer was turned off. What was translated before that is in the file.',
}
