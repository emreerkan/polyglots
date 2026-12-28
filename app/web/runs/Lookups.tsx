import { strings } from './strings.js'

/**
 * How often the agent has used the memory and the glossary in the batch in
 * progress: the one sign of life in the minutes of a batch, under its clock.
 * In a batch it says none before the first, as an empty line looked like a gap;
 * between two, where nobody could look anything up, the line is empty and only
 * keeps its place, so that nothing moves. Without "yet": a model on this
 * computer never looks anything up, and nothing is wrong then. Not announced: a
 * screen reader would read out a new number every two seconds.
 */
export function Lookups({ run: { inFlight, lookups } }: { run: { inFlight: boolean; lookups?: number | undefined } }) {
  return <p>{inFlight ? strings.lookups(lookups ?? 0) : '\u00a0'}</p>
}
