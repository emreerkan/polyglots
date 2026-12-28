import { expect, it } from 'vitest'
import { strings as fetch } from '../../web/screens/fetch/strings.js'
import { strings as home } from '../../web/screens/home/strings.js'
import { strings as review } from '../../web/screens/review/strings.js'
import { strings as settings } from '../../web/screens/settings/strings.js'
import { strings as setup } from '../../web/screens/setup/strings.js'
import { strings as translate } from '../../web/screens/translate/strings.js'

// The two services a person chooses, and each screen has its words in a file
// of its own: one that is called "Drafts" in the setup and "Machine
// translation" in the settings is looked for in vain in either.
const AI = 'Review AI'
const MACHINE = 'Machine translation'

it('has one name for each of the two services, wherever they are named', () => {
  expect([setup.steps.ai, setup.titles.ai, settings.reviewerTitle]).toEqual([AI, AI, AI])
  expect([setup.steps.drafts, setup.titles.drafts, settings.engineTitle, translate.engine]).toEqual([MACHINE, MACHINE, MACHINE, MACHINE])
  // In a sentence.
  expect([home.steps.provider, home.steps.keys]).toEqual(['review AI', 'machine translation'])
  for (const words of [review.rulesOnlyAlways, fetch.rulesOnlyAlways, translate.reviewedByNone]) expect(words).toMatch(/^No review AI is set up/)
})

it('says what machine translation is, and that the AI comes after it', () => {
  expect(setup.about.drafts).toBe('The service that writes the first version of a translation, which the AI then checks.')
})

// As in src/tui/providers.ts, which the page and its tests cannot import.
// "Local" can be read as "of the locale", so what stands beside the name says
// where it runs. Not "on this computer" alone: the settings take the address of
// a server, which can be another machine.
it('has one name for the local model, the terminal app\'s, and says beside it where it runs', () => {
  expect([setup.reviewers.local, setup.engines.local, settings.reviewers.local.label, settings.engines.local.label, translate.engines.local]).toEqual([
    'Local model (experimental)', 'Local model', 'Local model', 'Local model', 'Local model',
  ])
  for (const words of [setup.costs.local, setup.engineCosts.local, settings.reviewers.local.description, settings.engines.local.description, translate.localModel('qwen3:8b')]) expect(words).toMatch(/on your computer or in your network/)
  expect(translate.localModel('qwen3:8b')).toMatch(/^qwen3:8b/)
})
