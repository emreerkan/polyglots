// A run over several files gives the events of all of them in one list, and the
// files can go side by side. The reducers know one run and would add them all
// up, so the events are sorted here before they reach one.

/** One file of a run over several, as src/cli/json-events.ts writes it on each event of it. */
export interface Item {
  // What the person chose it by: a project, or the file.
  input: string
  file: string
}

export interface ItemEvents<E> {
  item: Item
  events: E[]
}

const isItem = (value: unknown): value is Item =>
  typeof value === 'object' && value !== null && typeof (value as Item).file === 'string' && typeof (value as Item).input === 'string'

/**
 * The events of each file, in the order in which the files are first named,
 * and those of none: what is said of the whole run. `item-start` and
 * `item-end` are among a file's own.
 */
export function sortByItem<E extends object>(events: ReadonlyArray<E>): { items: Array<ItemEvents<E>>; rest: E[] } {
  const byFile = new Map<string, ItemEvents<E>>()
  const rest: E[] = []
  for (const event of events) {
    const item = (event as { item?: unknown }).item
    if (!isItem(item)) {
      rest.push(event)
      continue
    }
    const known = byFile.get(item.file)
    if (known) known.events.push(event)
    else byFile.set(item.file, { item, events: [event] })
  }
  return { items: [...byFile.values()], rest }
}
