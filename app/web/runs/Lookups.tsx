import { strings } from './strings.js'

/**
 * How often the agent has used the memory and the glossary in the batch in
 * progress: the one sign of life in the minutes of a batch, under its clock.
 * It has its line before there is a number, so that nothing moves when one
 * comes, and with an agent that gives none the line stays empty. Not announced:
 * a screen reader would read out a new number every two seconds.
 */
export function Lookups({ count }: { count: number | undefined }) {
  return <p>{count === undefined ? '\u00a0' : strings.lookups(count)}</p>
}
