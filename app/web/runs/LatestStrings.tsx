import type { JobEvent } from '../../src/serve/api-types.js'
import type { ReviewEntry, ReviewEntryOutcome, TranslateEntry, TranslateEntryOutcome } from '../../src/progress/events.js'
import { languageTagOf } from '../lib/locale.js'
import { EntryList, Panel, type Entry, type Tone } from '../ui/index.js'
import { strings } from './strings.js'

// As many as the terminal app shows at most.
const SHOWN = 12

const TONES: Record<ReviewEntryOutcome | TranslateEntryOutcome, Tone> = {
  approved: 'success', repaired: 'accent', flagged: 'warn', unreviewed: 'danger',
  memory: 'success', drafted: 'accent', fuzzy: 'warn', skipped: 'danger',
}

/** The last strings that were decided, the newest first. */
function latest(events: ReadonlyArray<JobEvent>): Entry[] {
  const found: Entry[] = []
  for (let i = events.length - 1; i >= 0 && found.length < SHOWN; i--) {
    const { seq, event } = events[i]!
    if (event.type !== 'entries') continue
    // Of either kind: what one has and the other lacks is undefined.
    const entries = event.entries as Array<Omit<ReviewEntry, 'outcome'> & { outcome: (ReviewEntry | TranslateEntry)['outcome'] }>
    for (let j = entries.length - 1; j >= 0 && found.length < SHOWN; j--) {
      const { msgid, outcome, rules, text, was, reason } = entries[j]!
      // The names of the rules say little to a reader, so they stand in only
      // where there is nothing better, as in a review of an earlier version.
      const note = reason ?? (rules === undefined || was !== undefined ? undefined : strings.rulesOf(rules))
      // By its place and not by its key, which has a control character in it.
      found.push({
        id: `${seq}-${j}`, source: msgid, tone: TONES[outcome], status: strings.outcomes[outcome],
        ...(text === undefined ? {} : { translation: text }), ...(was === undefined ? {} : { was }), ...(note === undefined ? {} : { note }),
      })
    }
  }
  return found
}

export interface LatestStringsProps {
  events: ReadonlyArray<JobEvent>
  /** What the run works in, so that the translations are read out in it. Unknown before it has started, or in a run of an earlier version. */
  locale: string | undefined
  /** How many of how many: "490 of 1,359". */
  note?: string | undefined
}

/** The strings that a run has just decided, of all its files. */
export function LatestStrings({ events, locale, note }: LatestStringsProps) {
  const lang = locale === undefined ? undefined : languageTagOf(locale)
  return (
    <Panel>
      <EntryList title={strings.latest} {...(note === undefined ? {} : { note })} entries={latest(events)} empty={strings.noneYet} {...(lang === undefined ? {} : { translationLang: lang })} />
    </Panel>
  )
}
