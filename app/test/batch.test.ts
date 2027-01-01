import { describe, expect, it } from 'vitest'
import { chunk, chunkByFile } from '../src/batch.js'

interface Item {
  id: string
  references: string[]
}

// "a3 b2" is three strings of a.php and then two of b.php, as a .po has them.
function items(spec: string): Item[] {
  const counts = new Map<string, number>()
  return spec.split(' ').flatMap((part) => {
    const file = part[0]!
    return Array.from({ length: Number(part.slice(1)) }, () => {
      const n = (counts.get(file) ?? 0) + 1
      counts.set(file, n)
      return { id: `${file}${n}`, references: file === '-' ? [] : [`${file}.php:${n}`] }
    })
  })
}
const ids = (batches: Item[][]) => batches.map((batch) => batch.map((item) => item.id).join(' '))

describe('chunkByFile', () => {
  it('brings the strings of one file into one batch', () => {
    expect(ids(chunkByFile(items('a2 b2 a1 b1'), 3))).toEqual(['a1 a2 a3', 'b1 b2 b3'])
  })

  it('leaves what fits in one batch as it is', () => {
    expect(ids(chunkByFile(items('a1 b1 a1'), 3))).toEqual(['a1 b1 a2'])
    expect(chunkByFile([], 3)).toEqual([])
  })

  it('does not split a file that fits in a batch over two', () => {
    expect(ids(chunkByFile(items('a2 b3 c1'), 3))).toEqual(['a1 a2 c1', 'b1 b2 b3'])
  })

  it('splits a file that is larger than a batch, and lets others join its last part', () => {
    expect(ids(chunkByFile(items('a4 b2'), 3))).toEqual(['a1 a2 a3', 'a4 b1 b2'])
  })

  // A batch is a call that somebody pays for, so a file is split before one is added.
  it('makes no more batches than the strings need', () => {
    const batches = chunkByFile(items('a2 b2 c2'), 3)
    expect(ids(batches)).toEqual(['a1 a2 c1', 'b1 b2 c2'])
  })

  it('reads the file of the first reference, whatever its form', () => {
    const of = (id: string, ...references: string[]) => ({ id, references })
    const list = [
      of('1', 'inc/a.php:12', 'inc/b.php:3'),
      of('2', 'inc/b.php:9'),
      of('3', 'inc/a.php', 'inc/c.php:1'),
      of('4', 'inc/b.php:40'),
    ]
    expect(ids(chunkByFile(list, 2))).toEqual(['1 3', '2 4'])
  })

  it('keeps strings with no reference together, in their order', () => {
    expect(ids(chunkByFile(items('-1 a1 -1 a1'), 2))).toEqual(['-1 -2', 'a1 a2'])
    expect(chunkByFile(items('-7'), 3)).toEqual(chunk(items('-7'), 3))
  })

  // The time left is reckoned from the batches so far, and a short one at the
  // start would promise an end that is far too near.
  it('puts the shortest batch last', () => {
    expect(ids(chunkByFile(items('a1 b6'), 3))).toEqual(['b1 b2 b3', 'b4 b5 b6', 'a1'])
  })

  it('divides the one file that is left over the room of the others', () => {
    expect(ids(chunkByFile(items('a3 b3 c3 d3'), 4))).toEqual(['a1 a2 a3 d1', 'b1 b2 b3 d2', 'c1 c2 c3 d3'])
  })

  it('loses nothing, repeats nothing and keeps the limits, whatever the files', () => {
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let round = 0; round < 300; round++) {
      const list = Array.from({ length: random(60) }, (_, i) => ({ id: String(i), references: [`${random(9)}.php:${i}`] }))
      const size = 1 + random(12)
      const batches = chunkByFile(list, size)
      expect(batches).toHaveLength(Math.ceil(list.length / size))
      expect(batches.every((batch) => batch.length > 0 && batch.length <= size)).toBe(true)
      expect(batches.flat().map((item) => Number(item.id)).sort((a, b) => a - b)).toEqual(list.map((_, i) => i))
    }
  })

  it('refuses a size that is none', () => {
    expect(() => chunkByFile(items('a2'), 0)).toThrow(RangeError)
  })
})
