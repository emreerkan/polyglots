import type { SetupStepName } from '../../../src/serve/api-types.js'
import { aboutText, numberText } from '../../ui/index.js'

export const strings = {
  title: 'Home',
  loading: 'Loading your runs',
  loadingSetup: 'Looking at your settings',

  // --- What to do next ---
  problemTitle: 'Something is wrong with your settings',
  setUp: 'Set up',
  setUpFirst: 'Set polyglots up first',
  setUpFirstWhat: (missing: string) => `Reviews need your locale, its glossary, and an AI to ask. ${missing}`,
  notComplete: 'The setup is not complete',
  missing: (steps: ReadonlyArray<SetupStepName>) => `Missing: ${steps.map((step) => strings.steps[step]).join(', ')}.`,
  steps: {
    locale: 'locale',
    provider: 'AI reviewer',
    keys: 'keys for drafts',
    glossary: 'glossary',
    memory: 'translation memory',
    rules: 'locale rules',
  } satisfies Record<SetupStepName, string>,
  noRun: 'No run yet',
  noRunWhat: 'Review a file that you have, or fetch what waits for a review on WordPress.org.',
  review: 'Review a file',
  fetch: 'Fetch from WordPress.org',

  // --- The runs that go on ---
  now: 'Running now',
  // By the kind of the run. One of a terminal can be of a kind that has no
  // screen here.
  kinds: { review: 'Review', translate: 'Translate', fetch: 'Fetch' } as Partial<Record<string, string>>,
  elsewhereWhat: 'What runs in a terminal runs outside this window, so it can only be followed and stopped there.',
  looking: 'Looking how far it is',
  starting: 'Starting',
  batchOf: (n: number, of: number) => `Batch ${numberText(n)} of ${numberText(of)}`,
  batchesDone: (n: number, of: number) => `${numberText(n)} of ${numberText(of)} batches`,
  filesDone: (n: number) => (n === 0 ? 'No file finished yet' : `${numberText(n)} ${n === 1 ? 'file' : 'files'} finished`),
  left: (ms: number) => `${aboutText(ms)} left`,
  pauses: 'pauses after this batch',
  stops: 'stops after this batch',
  stopsItself: 'stops by itself',

  // --- The runs that are over ---
  recent: 'Recent runs',
  noRecent: 'None has ended yet.',
  columns: { run: 'Run', kind: 'What', state: 'How it ended', ended: 'When' },
}
