import type { ReviewProgressState } from '../../../src/progress/review.js'
import { StatGrid, StatTile } from '../../ui/index.js'
import { strings } from './strings.js'

/** What became of the strings so far, for a review with no summary yet, or none at all. */
export function Counts({ state }: { state: ReviewProgressState }) {
  const { approved, repaired, flagged, unreviewed } = state.outcomes
  return (
    <>
      <StatGrid>
        <StatTile value={approved} label={strings.approved} />
        <StatTile value={repaired} label={strings.repaired} />
        <StatTile value={flagged + unreviewed} label={strings.needYou} />
        <StatTile value={state.memoryApproved + state.memoryRepaired} label={strings.fromMemory} />
      </StatGrid>
      {state.cachedEntries > 0 && <p>{strings.resumed(state.cachedEntries)}</p>}
      {state.ruleFlagged + state.suspects > 0 && <p>{strings.rules(state.ruleFlagged, state.suspects)}</p>}
      {state.memoryNotTrusted && <p>{strings.memoryNotTrusted}</p>}
    </>
  )
}
