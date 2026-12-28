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
