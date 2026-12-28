import type { DraftEngineId, ReviewerState, SystemInfo } from '../../../src/serve/api-types.js'
import { listOf } from '../../locale-parts/index.js'

type Reviewer = SystemInfo['reviewer']

// Named by the account that a person has. The program behind it is a name that
// most of them have never read.
const PRODUCTS = { claude: 'Claude Code', antigravity: 'Antigravity', codex: 'Codex', local: 'Local model', none: 'No AI' } as const
const ACCOUNTS = { claude: 'Claude', antigravity: 'Google', codex: 'ChatGPT', local: 'The local model', none: 'No AI' } as const
const VENDORS = { claude: 'Anthropic', antigravity: 'Google', codex: 'OpenAI' } as const

export const strings = {
  title: 'Set up polyglots',
  section: 'Setup',
  loading: 'Looking at what is set up',

  // --- The steps ---
  steps: { locale: 'Locale', ai: 'Review AI', drafts: 'Machine translation', replies: 'Replies', done: 'Ready' },
  titles: {
    locale: 'Your locale',
    ai: 'Review AI',
    drafts: 'Machine translation',
    replies: 'Your replies',
    done: 'Your setup',
  },
  about: {
    locale: 'The language you translate WordPress into.',
    ai: 'It reads each translation and says what is wrong with it.',
    drafts: 'The service that writes the first version of a translation, which the AI then checks.',
    replies: 'After a review, polyglots writes the reply to the person who asked for it. You can leave out either, or both.',
    done: 'What is set up. You can come back here at any time, from the settings.',
  },
  back: 'Back',
  next: 'Next',
  goOn: 'Go on without a change',
  skip: 'Skip for now',
  later: 'Not now',
  needsLocale: 'Choose your locale first',
  needsLocaleWhy: 'A reply template belongs to a locale.',
  chooseLocale: 'Choose a locale',

  // --- Locale ---
  locale: 'Locale',
  localeHow: 'Type its name, in English or in its own language, or its code.',
  localePlaceholder: 'Türkçe, Turkish, tr_TR',
  loadingLocales: 'Loading the locales',
  localeMissing: 'Choose your locale from the list.',
  useLocale: 'Use this locale',

  // --- AI ---
  loadingReviewers: 'Looking for what is on this computer. This can take a few seconds.',
  ready: 'Ready to use',
  whichReviewer: 'Which one should check your translations?',
  reviewerMissing: 'Choose one first.',
  useReviewer: 'Use this one',
  reviewers: {
    claude: `Claude, with ${PRODUCTS.claude}`,
    antigravity: `Google, with ${PRODUCTS.antigravity}`,
    codex: `ChatGPT, with ${PRODUCTS.codex}`,
    local: `${PRODUCTS.local} (experimental)`,
    none: PRODUCTS.none,
  } satisfies Record<Reviewer, string>,
  costs: {
    claude: 'Uses your Claude subscription or API credits.',
    antigravity: "Uses your Google account's Antigravity quota.",
    codex: "Uses your ChatGPT plan's Codex limits.",
    local: 'Usually free. Uses the model server that you set up, such as Ollama. Slower, and less thorough than the others.',
    none: 'Only the built-in checks. Meaning and tone are yours to judge. You can add an AI later.',
  } satisfies Record<Reviewer, string>,
  others: 'Can be set up',
  othersWhat: 'You need an account with one of these. The apps of Claude, ChatGPT and Google for the desktop or the phone are not enough: polyglots works with a small program of theirs, and can install it for you.',
  columns: { reviewer: 'Account', state: 'What is left', action: 'Set up' },
  states: {
    ready: 'Ready',
    'not-installed': 'Not installed.',
    'not-found': 'Your settings say where it is, and it is not there.',
    broken: 'Installed, but it does not start. Install it again from its own page, then check again.',
    'signed-out': 'Installed. You need to sign in.',
    'not-connected': 'Installed. polyglots still has to be connected to it.',
  } satisfies Record<ReviewerState, string>,
  install: (id: keyof typeof VENDORS) => `Install ${PRODUCTS[id]}`,
  signIn: (id: keyof typeof VENDORS) => `Sign in to ${PRODUCTS[id]}`,
  connect: (id: keyof typeof VENDORS) => `Connect ${PRODUCTS[id]}`,
  guide: 'Open its guide',
  guides: {
    claude: 'https://code.claude.com/docs/en/setup',
    antigravity: 'https://antigravity.google/docs/getting-started',
    codex: 'https://developers.openai.com/codex/cli',
  },
  checkAgain: 'Check again',
  installTitle: (id: keyof typeof VENDORS) => `Install ${PRODUCTS[id]} from ${VENDORS[id]}?`,
  installWhat: (id: keyof typeof VENDORS) => `polyglots downloads it from ${VENDORS[id]}. Then a page opens in your browser, where you sign in with your ${ACCOUNTS[id]} account.`,
  connectWhat: 'polyglots also adds itself to the settings of Antigravity. Your other settings there stay the same.',
  cancel: 'Cancel',
  installNow: 'Install',
  settingUp: (id: keyof typeof VENDORS) => `Setting up ${PRODUCTS[id]}`,
  stages: {
    install: (installs: boolean) => (installs ? 'Installing. This can take a few minutes.' : 'Checking what is left to do'),
    'sign-in': () => 'Waiting for you to sign in, in your browser',
    connect: () => 'Connecting it to polyglots',
  },
  signInHow: 'A page has opened in your browser. Sign in there and come back. If no page has opened, open it here.',
  // "may": the page is the agent's own, and polyglots never sees it.
  signInEnds: 'At the end, the sign-in page may tell you to return to the terminal. Come back to this window instead.',
  openSignIn: 'Open the sign-in page',
  isReady: (id: keyof typeof VENDORS) => `${PRODUCTS[id]} is ready, and checks your translations from now on.`,
  notReady: (id: keyof typeof VENDORS) => `${PRODUCTS[id]} is not ready`,

  // --- Machine translation ---
  whichEngine: 'Which service should write it?',
  engineMissing: 'Choose one first.',
  engines: { deepl: 'DeepL', openai: 'OpenAI', local: PRODUCTS.local, none: 'Translation memory only' } satisfies Record<DraftEngineId, string>,
  engineCosts: {
    deepl: 'Needs a key from DeepL, which has a free plan.',
    openai: 'Needs a key from OpenAI, and is paid for by use.',
    local: 'Usually free. Uses the model server that you set up, such as Ollama, and works while that is open.',
    none: 'Free. What the memory does not know stays untranslated, for you.',
  } satisfies Record<DraftEngineId, string>,
  key: (engine: 'deepl' | 'openai') => `Key from ${engine === 'deepl' ? 'DeepL' : 'OpenAI'}`,
  keyThere: 'There is one already. Leave this empty to keep it.',
  keyOutside: 'There is one already, set outside of polyglots by your computer’s environment. It is used before one that you save here.',
  keyHow: 'It is kept on this computer only.',
  keyMissing: 'Paste the key, or choose another service.',
  keyWhere: 'Make a key',
  keyPages: { deepl: 'https://www.deepl.com/your-account/keys', openai: 'https://platform.openai.com/api-keys' },
  save: 'Save',

  // --- Replies ---
  userTitle: 'Your name on WordPress.org',
  user: 'WordPress.org user name',
  userWhat: 'For the link to your translations in the reply. Without it the reply has no link.',
  loadingUser: 'Looking for your user name',
  saveUser: 'Save the user name',
  userSaved: 'The user name is saved.',
  templateTitle: 'Reply template',
  templateWhat: (locale: string) => `The text around the result, which you post to the forum. There is none for ${locale} yet.`,
  makeTemplate: 'Make a reply template from the starter text',
  hasTemplate: (locale: string) => `There is a reply template for ${locale}.`,
  changeTemplate: 'Read and change it in the settings',

  // --- The end ---
  isComplete: 'You can review your first translation now.',
  isNotComplete: 'A review cannot start yet',
  isMissing: (names: readonly string[]) => `Still missing: ${listOf(names)}.`,
  goThere: 'Set it up',
  glossary: 'Glossary',
  almostReady: 'Almost ready',
  almostReadyWhat: 'The glossary is still on its way. A review can start as soon as it is here.',
  review: 'Review a file',
  fetch: 'Fetch from translate.wordpress.org',
  summary: 'The steps',
  summaryColumns: { step: 'Step', state: 'State' },
  stepStates: { done: 'Done', missing: 'Missing', optional: 'Not set up', unknown: 'Not known', running: 'In progress' },
  usage: 'One last question: may polyglots send totals?',
  // What is in it is UsagePayload, src/usage/payload.ts.
  usageWhat: 'At most once a week: how many strings were reviewed, translated and repaired, in how many projects, and how often each kind of mistake was found, with the version of polyglots and a random id. Its website shows them, added to those of everybody else. No name, no locale, no project and no text is sent. You can leave this open, and then nothing is sent.',
  usageSee: 'Settings show exactly what it is',
  usageSaved: 'Saved. You can change this in Settings.',
  usageNo: "Don't send",
  usageYes: 'Send the totals',

}
