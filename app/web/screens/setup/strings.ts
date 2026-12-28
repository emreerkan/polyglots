import type { DraftEngineId, ReviewerState, SetupProblem, SystemInfo } from '../../../src/serve/api-types.js'
import { count } from '../../runs/index.js'
import { numberText } from '../../ui/index.js'

type Reviewer = SystemInfo['reviewer']

const stringCount = (n: number): string => count(n, 'string', 'strings')
const megabytes = (bytes: number): string => (bytes < 1024 * 1024 ? 'less than 1 MB' : `${numberText(Math.round(bytes / 1024 / 1024))} MB`)
/** "a", "a and b", "a, b and c". */
const listOf = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

// Named by the account that a person has. The program behind it is a name that
// most of them have never read.
const PRODUCTS = { claude: 'Claude Code', antigravity: 'Antigravity', codex: 'Codex', local: 'Local model', none: 'No AI' } as const
const ACCOUNTS = { claude: 'Claude', antigravity: 'Google', codex: 'ChatGPT', local: 'The local model', none: 'No AI' } as const
const VENDORS = { claude: 'Anthropic', antigravity: 'Google', codex: 'OpenAI' } as const

export const strings = {
  title: 'Set up polyglots',
  section: 'Setup',
  loading: 'Looking at what is set up',
  problemTitle: 'Something is wrong with your settings',

  // --- The steps ---
  steps: { locale: 'Locale', ai: 'AI', drafts: 'Drafts', glossary: 'Glossary', memory: 'Memory', rules: 'Rules', replies: 'Replies', done: 'Ready' },
  titles: {
    locale: 'Your locale',
    ai: 'Your AI reviewer',
    drafts: 'Machine drafts',
    glossary: 'Your glossary',
    memory: 'Translation memory',
    rules: 'Rules of your locale',
    replies: 'Your replies',
    done: 'Your setup',
  },
  about: {
    locale: 'The language you translate WordPress into.',
    ai: 'It reads each translation and says what is wrong with it.',
    drafts: 'What writes a first translation of a string when your memory has none.',
    glossary: 'A review checks that each term is translated as your team has agreed. It cannot start without.',
    memory: 'What was translated before, so that the same words are used again. Reviews work without it too.',
    rules: 'What your team has agreed beyond the glossary: how to address the reader, dates, common mistakes.',
    replies: 'After a review, polyglots writes the reply to the person who asked for it. Reviews work without both of these.',
    done: 'What is set up. You can come back here at any time.',
  },
  back: 'Back',
  next: 'Next',
  skip: 'Skip for now',
  later: 'Not now',
  needsLocale: 'Choose your locale first',
  needsLocaleWhy: 'Everything in this step belongs to a locale.',
  chooseLocale: 'Choose a locale',
  goesOn: 'You can go to the next step or close this window. It goes on by itself.',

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
    local: 'A model on this computer (experimental)',
    none: PRODUCTS.none,
  } satisfies Record<Reviewer, string>,
  costs: {
    claude: 'Uses your Claude subscription or API credits.',
    antigravity: "Uses your Google account's Antigravity quota.",
    codex: "Uses your ChatGPT plan's Codex limits.",
    local: 'Free. Slower, and less thorough than the others.',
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
  stop: 'Stop',
  isReady: (id: keyof typeof VENDORS) => `${PRODUCTS[id]} is ready, and checks your translations from now on.`,
  notReady: (id: keyof typeof VENDORS) => `${PRODUCTS[id]} is not ready`,
  tryAgain: 'Try again',

  // --- Drafts ---
  whichEngine: 'What should write the drafts?',
  engineMissing: 'Choose one first.',
  engines: { deepl: 'DeepL', openai: 'OpenAI', local: 'A model on this computer', none: 'Only the translation memory' } satisfies Record<DraftEngineId, string>,
  engineCosts: {
    deepl: 'Needs a key from DeepL, which has a free plan.',
    openai: 'Needs a key from OpenAI, and is paid for by use.',
    local: 'Free. Works while the program that runs the model is open.',
    none: 'Free. What the memory does not know stays untranslated, for you.',
  } satisfies Record<DraftEngineId, string>,
  key: (engine: 'deepl' | 'openai') => `Key from ${engine === 'deepl' ? 'DeepL' : 'OpenAI'}`,
  keyThere: 'There is one already. Leave this empty to keep it.',
  keyOutside: 'There is one already, set outside of polyglots by your computer’s environment. It is used before one that you save here.',
  keyHow: 'It is kept on this computer only.',
  keyMissing: 'Paste the key, or choose another engine.',
  keyWhere: 'Make a key',
  keyPages: { deepl: 'https://www.deepl.com/your-account/keys', openai: 'https://platform.openai.com/api-keys' },
  save: 'Save',

  // --- Glossary ---
  hasGlossary: (locale: string) => `The ${locale} glossary is here.`,
  noGlossary: (locale: string) => `The ${locale} glossary is not here yet.`,
  glossaryFrom: 'From translate.wordpress.org',
  getGlossary: 'Get the glossary',
  getAgain: 'Get it again',
  getAgainWhat: 'A term you have changed stays yours, unless translate.wordpress.org has changed it since.',
  gettingGlossary: 'Getting the glossary',
  readingGlossary: 'Reading your file',
  gotGlossary: (n: number) => `${count(n, 'term', 'terms')} added.`,
  glossaryFile: 'From a file',
  glossaryFileWhat: 'A .csv file, as translate.wordpress.org exports a glossary. Its terms take the place of the same terms in yours.',
  dropCsv: 'Drop a .csv file here',
  chooseFile: 'Choose a file',
  copied: 'It is copied to your folder.',
  adding: 'Adding the file',
  removedTitle: 'Your changes that were replaced',
  removedWhat: 'translate.wordpress.org has changed these terms since you did.',
  removedColumns: { term: 'Term', mine: 'Yours', theirs: 'Now' },
  removedMine: 'Removed',
  removedTheirs: 'Not in the glossary any more',
  writeTerms: 'Write terms yourself',

  // --- Memory ---
  hasMemory: (n: number, locale: string) => `Your memory has ${stringCount(n)} in ${locale}.`,
  loadingPublished: 'Asking what there is for your locale',
  notAnswered: 'Nobody answered',
  notAnsweredWhat: 'The site with the memories and the rules could not be reached. Check your internet connection, or go on and come back later.',
  published: 'From translate.wordpress.org',
  publishedMemory: (n: number, projects: number, locale: string) =>
    n === 0 ? `There is a memory for ${locale}.` : `${stringCount(n)} of ${count(projects, 'project', 'projects')}, translated into ${locale} on translate.wordpress.org.`,
  memoryAdds: 'It adds what you do not have, and changes nothing of yours.',
  getMemory: (bytes: number, isHere: boolean) => `${isHere ? 'Get what is new' : 'Get the memory'}${bytes === 0 ? '' : ` (${megabytes(bytes)})`}`,
  noMemory: (locale: string) => `There is no memory for ${locale} to download. It fills with what you add yourself.`,
  gettingMemory: 'Downloading and reading the memory',
  readingMemory: 'Reading your file',
  importing: (done: number, total: number) => `${numberText(done)} of ${stringCount(total)}`,
  gotMemory: (n: number, added: number | undefined) =>
    added === undefined ? `${stringCount(n)} read from your file.` : added === 0 ? 'Your memory had all of it already.' : `${stringCount(added)} added.`,
  memoryFile: 'From a file',
  memoryFileWhat: 'A .tmx file from a translation program, or a .po file from translate.wordpress.org. Add only what is approved: everything in it is taken as right.',
  dropMemory: 'Drop a .tmx or .po file here',

  // --- Rules ---
  hasRules: (locale: string) => `The rules for ${locale} are here.`,
  rules: {
    maintained: (locale: string) => `The ${locale} team has written rules and looks after them.`,
    draft: (locale: string) => `There are rules for ${locale}, but only as a draft: nobody of the team has checked them yet.`,
    none: (locale: string) => `There are no rules for ${locale} yet. The checks that polyglots has for every language work all the same.`,
  },
  maintainers: 'Looked after by',
  getRules: 'Get the rules',
  gettingRules: 'Getting the rules',

  // --- Replies ---
  userTitle: 'Your name on WordPress.org',
  user: 'WordPress.org user name',
  userWhat: 'For the link to your translations in the reply. Without it the reply has no link.',
  loadingUser: 'Looking for your user name',
  saveUser: 'Save the user name',
  userSaved: 'The user name is saved.',
  templateTitle: 'Reply template',
  loadingTemplate: 'Looking for your template',
  templateWhat: (locale: string) => `The text around the result, which you post to the forum. There is none for ${locale} yet.`,
  makeTemplate: 'Make a reply template from the starter text',
  hasTemplate: (locale: string) => `There is a reply template for ${locale}.`,
  changeTemplate: 'Read and change it in the settings',

  // --- The end ---
  isComplete: 'You can review your first translation now.',
  isNotComplete: 'A review cannot start yet',
  isMissing: (names: readonly string[]) => `Still missing: ${listOf(names)}.`,
  goThere: 'Set it up',
  review: 'Review a file',
  fetch: 'Fetch from translate.wordpress.org',
  summary: 'The steps',
  summaryColumns: { step: 'Step', state: 'State' },
  stepStates: { done: 'Done', missing: 'Missing', optional: 'Not set up', unknown: 'Not known', running: 'Going on' },
  usage: 'One last question: may polyglots send totals?',
  // What is in it is UsagePayload, src/usage/payload.ts.
  usageWhat: 'At most once a week: how many strings were reviewed, translated and repaired, in how many projects, and how often each kind of mistake was found, with the version of polyglots and a random id. Its website shows them, added to those of everybody else. No name, no locale, no project and no text is sent. You can leave this open, and then nothing is sent.',
  usageSee: 'Settings show exactly what it is',
  usageSaved: 'Saved. You can change this in Settings.',
  usageNo: "Don't send",
  usageYes: 'Send the totals',

  // --- What can go wrong ---
  failed: { glossary: 'The glossary was not added', memory: 'The memory was not added', rules: 'The rules were not added' },
  problems: {
    'no-answer': 'There was no answer. Check your internet connection, then try again.',
    'nothing-there': 'There is none for your locale.',
    'too-new': 'It needs a newer version of polyglots. Update polyglots, then try again.',
    unreadable: 'It is not in a form that polyglots can read. Nothing was added.',
    'other-locale': 'The file is for another language. Nothing was added.',
    'no-locale': 'The file does not say which one language it is for, so nothing was added. Export it again from translate.wordpress.org, which writes the language into it.',
    'run-going': 'A run has started since, and this would change what it works with. Try again when the run has ended.',
    empty: 'There is nothing in it for your locale.',
    disk: 'It could not be saved. Check that the disk has room and that no other polyglots is working, then try again.',
    unknown: 'Something went wrong. Try again.',
    install: 'It could not be installed or started. Check your internet connection, then try again. Its guide shows how to install it yourself.',
    'not-found': 'It was installed, but polyglots cannot see it yet. Restart the computer, open polyglots, and check again.',
    'sign-in': 'The sign-in did not finish. Try again, and stay on the page in your browser until it says that you are signed in.',
    connect: 'It is installed, but polyglots could not be connected to it. Open its own app once, close it, and try again.',
  } satisfies Record<SetupProblem, string>,
  noGlossaryThere: (locale: string) => `translate.wordpress.org has no glossary for ${locale} yet. Add a file, or write the first terms yourself: a review needs at least one.`,
}
