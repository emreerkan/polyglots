import type { LocalePart, SetupProblem } from '../../src/serve/api-types.js'
import { count } from '../runs/index.js'
import { numberText } from '../ui/index.js'

const stringCount = (n: number): string => count(n, 'string', 'strings')
/** "a", "a and b", "a, b and c". */
export const listOf = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

const IN_A_SENTENCE: Record<LocalePart, string> = { glossary: 'the glossary', memory: 'the translation memory', rules: 'the rules' }
const listed = (parts: readonly LocalePart[]): string => listOf(parts.map((part) => IN_A_SENTENCE[part]))

// What the setup and the settings say of a glossary, a memory and rules.
export const strings = {
  names: { glossary: 'Glossary', memory: 'Memory', rules: 'Rules' } satisfies Record<LocalePart, string>,
  /** Under what chooses a locale. Each from where it is published: the glossary is the team's own, on translate.wordpress.org. */
  gets: 'Choosing a locale downloads its glossary from translate.wordpress.org, and its translation memory and rules from polyglots-data.',
  getting: (parts: readonly LocalePart[], locale: string) => `Saved. ${listed(parts).replace(/^t/, 'T')} for ${locale} ${parts.length > 1 || parts[0] === 'rules' ? 'are' : 'is'} being fetched.`,

  // --- How each stands ---
  partsOf: (locale: string) => `${locale}: glossary, memory and rules`,
  loadingParts: 'Looking at what there is for your locale',
  states: { here: 'Done', running: 'In progress', waiting: 'Waiting', none: 'Not available for this locale yet', draft: 'Only a draft yet', declined: 'You do without it', missing: 'Not downloaded yet', failed: 'Not downloaded', incomplete: 'Incomplete' },
  terms: (n: number) => count(n, 'term', 'terms'),
  strings: stringCount,
  progress: (done: number, total: number) => `${numberText(done)} of ${stringCount(total)}`,
  waitsWhat: 'It begins when what goes on before it has ended.',
  incompleteWhat: 'Its download broke off, so only a part of it is here.',
  draftWhat: 'Nobody of the team has checked these rules yet. You can use them in the settings.',
  tryAgain: 'Try again',
  download: 'Download',
  ownFiles: 'Use your own files',

  // --- By hand ---
  chooseFile: 'Choose a file',
  copied: 'It is copied to your folder.',
  adding: 'Adding the file',
  readingFile: 'Reading your file',
  stop: 'Stop',
  busy: 'Something is being added just now. You can add a file when that has ended.',

  glossaryWhat: 'A review checks that each term is translated as your team has agreed. It cannot start without.',
  getAgain: 'Get it again',
  getAgainWhat: 'A term you have changed stays yours, unless translate.wordpress.org has changed it since.',
  gotGlossary: (n: number) => `${count(n, 'term', 'terms')} added.`,
  glossaryFileWhat: 'From a file: a .csv, as translate.wordpress.org exports a glossary. Its terms take the place of the same terms in yours.',
  dropCsv: 'Drop a .csv file here',
  removedTitle: 'Your changes that were replaced',
  removedWhat: 'translate.wordpress.org has changed these terms since you did.',
  removedColumns: { term: 'Term', mine: 'Yours', theirs: 'Now' },
  removedMine: 'Removed',
  removedTheirs: 'Not in the glossary any more',
  noGlossaryThere: (locale: string) => `translate.wordpress.org has no glossary for ${locale} yet. Add a file, or write the first terms yourself: a review needs at least one.`,
  writeTerms: 'Write terms yourself',

  memoryWhat: 'What was translated before, so that the same words are used again. Reviews work without it too.',
  publishedMemory: (n: number, projects: number, locale: string) =>
    n === 0 ? `There is a memory for ${locale}.` : `${stringCount(n)} of ${count(projects, 'project', 'projects')}, translated into ${locale} on translate.wordpress.org.`,
  memoryAdds: 'It adds what you do not have, and changes nothing of yours.',
  getNew: 'Get what is new',
  doWithout: 'Do without it',
  gotMemory: (n: number, added: number | undefined) =>
    added === undefined ? `${stringCount(n)} read from your file.` : added === 0 ? 'Your memory had all of it already.' : `${stringCount(added)} added.`,
  memoryFileWhat: 'From a file: a .tmx from a translation program, or a .po from translate.wordpress.org. Add only what is approved: everything in it is taken as right.',
  dropMemory: 'Drop a .tmx or .po file here',

  rulesWhat: 'What your team has agreed beyond the glossary: how to address the reader, dates, common mistakes.',
  rules: {
    draft: (locale: string) => `There are rules for ${locale}, but only as a draft: nobody of the team has checked them yet.`,
    none: (locale: string) => `There are no rules for ${locale} yet. The checks that polyglots has for every language work all the same.`,
  },
  maintainers: 'Looked after by',
  useDraft: 'Use the draft',

  // --- What can go wrong ---
  failed: { glossary: 'The glossary was not added', memory: 'The memory was not added', rules: 'The rules were not added' } satisfies Record<LocalePart, string>,
  problems: {
    'no-answer': 'There was no answer. Check your internet connection, then try again.',
    'nothing-there': 'There is none for your locale.',
    'too-new': 'It needs a newer version of polyglots. Update polyglots, then try again.',
    unreadable: 'It is not in a form that polyglots can read. Nothing was added.',
    'other-locale': 'The file is for another language. Nothing was added.',
    'no-locale': 'The file does not say which one language it is for, so nothing was added. Export it again from translate.wordpress.org, which writes the language into it.',
    'run-going': 'A run is going, and this would change what it works with. Try again when the run has ended.',
    empty: 'There is nothing in it for your locale.',
    disk: 'It could not be saved. Check that the disk has room and that no other polyglots is working, then try again.',
    unknown: 'Something went wrong. Try again.',
    install: 'It could not be installed or started. Check your internet connection, then try again. Its guide shows how to install it yourself.',
    'not-found': 'It was installed, but polyglots cannot see it yet. Restart the computer, open polyglots, and check again.',
    'sign-in': 'The sign-in did not finish. Try again, and stay on the page in your browser until it says that you are signed in.',
    connect: 'It is installed, but polyglots could not be connected to it. Open its own app once, close it, and try again.',
  } satisfies Record<SetupProblem, string>,
}
