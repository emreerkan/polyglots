export function chunk<T>(items: T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError(`chunk size must be a positive integer, got ${size}`)
  }
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size))
  }
  return out
}

/** The file of a .po reference: "inc/menu.php" of "inc/menu.php:12". */
export const referenceFile = (ref: string): string => ref.replace(/:\d+$/, '')

/**
 * The items in batches, those of one source file in the same batch as far as
 * that is possible, so that the model sees the strings of a screen together.
 *
 * It makes exactly as many batches as chunk does. Starting a new batch for each
 * file that no longer fits would keep every file whole, but a batch is a call
 * that somebody pays for, in money or in a quota. So a file takes the first
 * batch with room for all of it, in the order of the files, and only when none
 * has is it divided over the room that is left. That can be a few strings in
 * each of many batches, when every other file all but fills one: one file is
 * then seen in pieces, where chunk would have cut nearly all of them in two.
 *
 * The shortest batch goes last, where chunk has it. The time left is reckoned
 * from the batches before, and a short first one would make it far too little.
 *
 * What fits in one batch keeps its order, as there is nothing to bring together.
 */
export function chunkByFile<T extends { references: readonly string[] }>(items: T[], size: number): T[][] {
  const plain = chunk(items, size)
  if (plain.length < 2) return plain

  const files = new Map<string, number[]>()
  for (const [at, item] of items.entries()) {
    // '' for those with no reference, which so stay together.
    const file = referenceFile(item.references[0] ?? '')
    const places = files.get(file)
    if (places) places.push(at)
    else files.set(file, [at])
  }
  const batches: number[][] = []
  const rest: number[][] = []
  for (const places of files.values()) {
    const parts = chunk(places, size)
    for (const part of parts) (part.length === size ? batches : rest).push(part)
  }
  const open: number[][] = Array.from({ length: plain.length - batches.length }, () => [])
  const homeless: number[][] = []
  for (const part of rest) {
    const batch = open.find((b) => b.length + part.length <= size)
    if (batch) batch.push(...part)
    else homeless.push(part)
  }
  // The roomiest first, so that it falls into as few parts as can be.
  const room = [...open].sort((a, b) => a.length - b.length)
  for (const part of homeless) {
    while (part.length > 0) {
      const batch = room[0]!
      batch.push(...part.splice(0, size - batch.length))
      if (batch.length === size) room.shift()
    }
  }
  const made = [...batches, ...open].sort((a, b) => a[0]! - b[0]!)
  const shortest = made.reduce((least, batch) => (batch.length <= least.length ? batch : least))
  return [...made.filter((batch) => batch !== shortest), shortest].map((batch) => batch.map((at) => items[at]!))
}
