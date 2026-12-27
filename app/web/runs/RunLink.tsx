import type { RunRow } from './run-row.js'

/** The name of a run in a list, which leads to it where it can be opened. */
export function RunLink({ row: { run, href } }: { row: RunRow }) {
  const name = <bdi dir="auto">{run.title}</bdi>
  return href === undefined ? name : <a href={href}>{name}</a>
}
