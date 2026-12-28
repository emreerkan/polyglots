import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Adjudicator } from '../../src/audit/audit.js'
import { reviewFile } from '../../src/commands/review.js'
import { translateFile } from '../../src/commands/translate.js'
import { openJobsDb } from '../../src/jobs/db.js'
import { logsDir } from '../../src/logs/paths.js'
import type { reviewBatch } from '../../src/review/draft-review.js'
import { openDb, replaceGlossary } from '../../src/storage/index.js'
import type { ReviewEvent } from '../../src/types.js'
import type { TranslateEvent } from '../../src/progress/events.js'

// The way of the count from the agent to whoever watches the run. That an
// agent gives one is test/agent/lookups.test.ts.

const HEAD = 'msgid ""\nmsgstr ""\n"Language: tr\\n"\n"Content-Type: text/plain; charset=UTF-8\\n"\n"Plural-Forms: nplurals=2; plural=n > 1;\\n"\n'
let dir: string
let db: Database.Database
let jobsDb: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'polyglots-activity-'))
  db = openDb(join(dir, 'polyglots.db'))
  jobsDb = openJobsDb(join(dir, 'jobs.db'))
  replaceGlossary(db, 'tr', [{ sourceTerm: 'Settings', translation: 'Ayarlar', locale: 'tr' }])
})
afterEach(() => {
  db.close()
  jobsDb.close()
  rmSync(dir, { recursive: true, force: true })
})
const file = (translated: boolean): string => {
  const path = join(dir, 'plugin-tr.po')
  writeFileSync(path, HEAD + ['Cancel it', 'Open it'].map((source) => `\nmsgid "${source}"\nmsgstr "${translated ? 'Bir çeviri' : ''}"\n`).join(''))
  return path
}
const activities = (events: ReadonlyArray<{ type: string }>) => events.filter(({ type }) => type === 'activity')

it('a review tells the lookups of each batch, over both of its attempts', async () => {
  const events: ReviewEvent[] = []
  let calls = 0
  const adjudicate: Adjudicator = async (batch, opts) => {
    calls += 1
    opts.onLookups?.(calls)
    // The first batch fails once, after its lookups.
    if (calls === 1) throw new Error('no answer')
    return batch.map(({ id }) => ({ id, problem: false, categories: [], reason: 'ok' }))
  }
  await reviewFile({ file: file(true), locale: 'tr', db, jobsDb, provider: 'claude', batchSize: 1, adjudicate, onProgress: (e) => events.push(e) })
  expect(activities(events)).toEqual([
    { type: 'activity', index: 1, lookups: 1, at: expect.any(Number) },
    { type: 'activity', index: 1, lookups: 3, at: expect.any(Number) },
    { type: 'activity', index: 2, lookups: 3, at: expect.any(Number) },
  ])
  // The lookups have a log of their own, and this one is read by a person.
  const logs = readdirSync(logsDir()).filter((name) => name.includes('-run')).map((name) => readFileSync(join(logsDir(), name), 'utf8'))
  expect(logs.join('')).toContain('batch-start')
  expect(logs.join('')).not.toContain('"activity"')
})

it('a translate tells them of the review of its drafts', async () => {
  const events: TranslateEvent[] = []
  const review: typeof reviewBatch = async (inputs, opts) => {
    opts.onLookups?.(5)
    return inputs.map(({ key, drafts }) => ({ key, text: drafts, fuzzy: false, reason: 'ok' }))
  }
  const engine = { name: 'fake', translate: async (units: Array<{ key: string }>) => units.map(({ key }) => ({ key, drafts: ['Taslak'] })) }
  await translateFile({ file: file(false), locale: 'tr', mode: 'pending', draftEngine: 'deepl', engine: engine as never, provider: 'claude', review, db, jobsDb, onProgress: (e) => events.push(e) })
  expect(activities(events)).toEqual([{ type: 'activity', index: 1, lookups: 5, at: expect.any(Number) }])
})
