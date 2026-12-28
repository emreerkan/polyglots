import type { LocaleInfo, PartsAnswer, PartState, SetupWorks } from '../../src/serve/api-types.js'
import type { Loaded } from '../lib/use-api.js'
import { GlossaryPart } from './GlossaryPart.js'
import { MemoryPart } from './MemoryPart.js'
import { RulesPart } from './RulesPart.js'
import { useWorks } from './use-works.js'

/** What the panel of each part is given. */
export interface PartProps {
  locale: LocaleInfo
  now: PartState
  works: Loaded<SetupWorks>
  /** The glossary and the memory are in one database, and something is written into it or is about to be. */
  isBusy: boolean
}

/**
 * What a person does by hand with the glossary, the memory and the rules: a
 * file of their own, to get one again, to do without. For the settings, below
 * PartsStatus, which has the states: a panel says only what that does not.
 */
export function OwnParts({ from: { locale, parts } }: { from: PartsAnswer }) {
  const works = useWorks()
  if (locale === undefined || parts === undefined) return null
  // By the works too, which can be of the locale before this one.
  const isBusy = [parts.glossary, parts.memory, works.data?.glossary, works.data?.memory].some((one) => one?.state === 'running' || one?.state === 'waiting')
  const props = { locale, works, isBusy }
  return (
    <>
      <GlossaryPart key={`glossary ${locale.id}`} {...props} now={parts.glossary} />
      <MemoryPart key={`memory ${locale.id}`} {...props} now={parts.memory} />
      <RulesPart key={`rules ${locale.id}`} {...props} now={parts.rules} />
    </>
  )
}
