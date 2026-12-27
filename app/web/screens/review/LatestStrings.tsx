import type { JobEvent } from '../../../src/serve/api-types.js'
import type { ReviewEntry, ReviewEntryOutcome } from '../../../src/progress/events.js'
import type { ReviewProgressState } from '../../../src/progress/review.js'
import { EntryList, Panel, type Entry, type Tone } from '../../ui/index.js'
import { strings } from './strings.js'

// As many as the terminal app shows at most.
const SHOWN = 12

const TONES: Record<ReviewEntryOutcome, Tone> = { approved: 'success', repaired: 'accent', flagged: 'warn', unreviewed: 'danger' }

/** The last strings that were decided, the newest first. */
function latest(events: ReadonlyArray<JobEvent>): Entry[] {
  const found: Entry[] = []
  for (let i = events.length - 1; i >= 0 && found.length < SHOWN; i--) {
    const { seq, event } = events[i]!
    if (event.type !== 'entries') continue
    const entries = event.entries as ReviewEntry[]
    for (let j = entries.length - 1; j >= 0 && found.length < SHOWN; j--) {
      const { msgid, outcome, rules } = entries[j]!
      // By its place and not by its key, which has a control character in it.
      found.push({ id: `${seq}-${j}`, source: msgid, tone: TONES[outcome], status: strings.outcomes[outcome], ...(rules === undefined ? {} : { note: rules.join(', ') }) })
    }
  }
  return found
}

export function LatestStrings({ state, events }: { state: ReviewProgressState; events: ReadonlyArray<JobEvent> }) {
  const { approved, repaired, flagged, unreviewed } = state.outcomes
  // What the memory and an earlier review settled is decided as well.
  const decided = approved + repaired + flagged + unreviewed + state.memoryApproved + state.memoryRepaired + state.cachedEntries
  return (
    <Panel>
      <EntryList title={strings.latest} {...(state.started ? { note: strings.decided(decided, state.reviewable) } : {})} entries={latest(events)} empty={strings.noneYet} />
    </Panel>
  )
}
