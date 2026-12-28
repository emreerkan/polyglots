import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { reviewFile, type ReviewOptions } from '../../../src/commands/review.js'
import { reduceReviewProgress } from '../../../src/progress/review.js'
import { createRunControl } from '../../../src/run-control.js'
import { openDb, replaceGlossary } from '../../../src/storage/index.js'
import type { ReviewEvent } from '../../../src/types.js'
import { useLocaleFixture } from '../../locale-fixture.js'

// The problems that a screen counts while a review runs, against the ones its
// summary ends with, on real runs: what the rules condemned is told of before
// the first batch and is in a batch again.

const HEADER = `msgid ""
msgstr ""
"Content-Type: text/plain; charset=UTF-8\\n"
"Language: tr\\n"
"Plural-Forms: nplurals=2; plural=(n > 1);\\n"
`
// Every other one has lost its placeholder, which a rule proves.
const COUNT = 10
const PO = HEADER + Array.from({ length: COUNT }, (_, i) => `
msgid "${i % 2 === 0 ? '%s ' : ''}thing number ${i}"
msgstr "${i} numaralı şey"
`).join('')

let home: string
let db: Database.Database

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'polyglots-live-count-'))
  await writeFile(join(home, 'a-tr.po'), PO)
  db = openDb(join(home, 'polyglots.db'))
  replaceGlossary(db, 'tr', [{ locale: 'tr', sourceTerm: 'sidebar', translation: 'kenar çubuğu', partOfSpeech: 'noun' }])
})
useLocaleFixture('tr_TR.yaml')
afterEach(async () => {
  db.close()
  await rm(home, { recursive: true, force: true })
})

type Batch = Array<{ id: number; msgid: string }>
/** Finds a fault in one string that the rules let pass, beside those they condemned. */
const judge = async (batch: Batch) =>
  batch.map(({ id, msgid }) => ({ id, problem: msgid === 'thing number 3', categories: [] as never[], reason: 'x' }))

/** Two strings a batch, and what the screen counts after each event. */
async function run(options: Partial<ReviewOptions> = {}) {
  const events: ReviewEvent[] = []
  const counts: number[] = []
  const hear = (e: ReviewEvent): void => {
    if (e.type === 'done') return
    events.push(e)
    counts.push(reduceReviewProgress(events).problems)
  }
  // The stop is told by whoever has the keys, and not by the run.
  const leave = options.control?.subscribe((state) => state === 'stopping' && hear({ type: 'stopping', at: Date.now() }))
  const summary = await reviewFile({
    file: join(home, 'a-tr.po'), locale: 'tr', db, batchSize: 2, mcpConfigPath: join(home, 'mcp.json'), adjudicate: judge,
    onProgress: hear,
    ...options,
  })
  leave?.()
  expect(Math.max(...counts), 'the most it ever said').toBeLessThanOrEqual(summary.problems)
  return { summary, counts, last: counts.at(-1), events }
}

it('counts an entry that a rule condemned once, and ends on the number of the summary', async () => {
  const { summary, last, counts, events } = await run()
  expect(events.find((e) => e.type === 'rules-done')).toMatchObject({ flagged: 5 })
  expect(summary.problems).toBe(6)
  expect(last).toBe(6)
  // It moves with the batches, and does not jump at the end.
  expect(new Set(counts)).toEqual(new Set([0, 1, 3, 4, 5, 6]))
})

it('has what the rules alone decide at once', async () => {
  const { summary, last } = await run({ noAi: true })
  expect([summary.problems, last]).toEqual([5, 5])
})

it('has what an earlier run found', async () => {
  const control = createRunControl()
  let asked = 0
  const first = await run({ control, adjudicate: async (batch: Batch) => (++asked === 3 && control.stop(), judge(batch)) })
  expect(first.summary.pending).toBe(4)
  expect(first.last).toBe(first.summary.problems)
  const { summary, last } = await run()
  expect([summary.problems, last]).toEqual([6, 6])
  const { summary: again, last: atOnce } = await run()
  expect([again.problems, atOnce]).toEqual([6, 6])
})

it('has the entries of a batch that failed, once it is certain that they stay', async () => {
  let asked = 0
  // The first and the last, each with its one retry.
  const { summary, last } = await run({ adjudicate: async (batch: Batch) => { if (++asked <= 2 || asked >= 6) throw new Error('no'); return judge(batch) } })
  expect(summary).toMatchObject({ pending: 0, unreviewed: 4, problems: 8 })
  expect(last).toBe(8)
})

// Its last batches are taken back, and with them what they had.
it.each([4, 0])('never counts what a run that gives up takes back, after %i batches', async (good) => {
  let asked = 0
  const { summary, last } = await run({ batchSize: good === 4 ? 1 : 2, adjudicate: async (batch: Batch) => { if (++asked > good) throw new Error('no'); return judge(batch) } })
  expect(summary.failed).toBeDefined()
  expect(last).toBe(summary.problems)
})

it('never counts them either when the last batch of all is the one it gives up on', async () => {
  let asked = 0
  const { summary, last } = await run({ adjudicate: async (batch: Batch) => { if (++asked > 2) throw new Error('no'); return judge(batch) } })
  expect(summary).toMatchObject({ failed: expect.any(String), pending: 6 })
  expect(last).toBe(summary.problems)
})

// Batches fail and the person stops at any moment, over and over: the count is
// never above the summary's, and is the same at the last word before it.
it('agrees with the summary at the end of any run', async () => {
  let seed = 1
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  for (let i = 0; i < 60; i++) {
    const control = createRunControl()
    const [fails, stops] = [random() * 0.9, random() * 0.3]
    const { summary, last } = await run({
      control, fresh: true, batchSize: 1 + Math.floor(random() * 3),
      adjudicate: async (batch: Batch) => {
        if (random() < stops) control.stop()
        if (random() < fails) throw new Error('no')
        return judge(batch)
      },
    })
    expect(last, `run ${i}: ${JSON.stringify(summary)}`).toBe(summary.problems)
  }
}, 60_000)
