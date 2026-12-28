import type { SetupStepName } from '../../../src/serve/api-types.js'
import { batchesDone, batchOf, count } from '../../runs/index.js'
import { numberText } from '../../ui/index.js'

export const strings = {
  title: 'Home',
  loading: 'Loading your runs',
  loadingSetup: 'Looking at your settings',

  // --- What to do next ---
  setUp: 'Set up',
  setUpFirst: 'Set polyglots up first',
  setUpFirstWhat: (missing: string) => `Reviews need your locale, its glossary, and an AI to ask. ${missing}`,
  notComplete: 'The setup is not complete',
  missing: (steps: ReadonlyArray<SetupStepName>) => `Missing: ${steps.map((step) => strings.steps[step]).join(', ')}.`,
  coming: (steps: ReadonlyArray<SetupStepName>) => `Still being fetched: ${steps.map((step) => strings.steps[step]).join(', ')}.`,
  steps: {
    locale: 'locale',
    provider: 'review AI',
    keys: 'machine translation',
    glossary: 'glossary',
    memory: 'translation memory',
    rules: 'locale rules',
  } satisfies Record<SetupStepName, string>,
  noRun: 'No run yet',
  noRunWhat: 'Review a file that you have, or fetch what waits for a review on translate.wordpress.org.',
  review: 'Review a file',
  fetch: 'Fetch from translate.wordpress.org',

  // --- The runs that go on ---
  now: 'Running now',
  // By the kind of the run. One of a terminal can be of a kind that has no
  // screen here.
  kinds: { review: 'Review', translate: 'Translate', fetch: 'Fetch' } as Partial<Record<string, string>>,
  looking: 'Looking how far it is',
  starting: 'Starting',
  batchOf,
  batchesDone,
  filesDone: (n: number) => (n === 0 ? 'No file finished yet' : `${count(n, 'file', 'files')} finished`),
  filesOf: (n: number, of: number) => `${numberText(n)} of ${count(of, 'file', 'files')}`,
  pauses: 'pauses after this batch',
  stops: 'stops after this batch',
  stopsItself: 'stops by itself',

  // --- The runs that are over ---
  recent: 'Recent runs',
  noRecent: 'None has ended yet.',
  columns: { run: 'Run', state: 'How it ended', ended: 'When' },
}
