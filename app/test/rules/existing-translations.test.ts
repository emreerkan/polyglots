import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { auditEntries } from '../../src/audit/audit.js'
import { buildAuditPrompt } from '../../src/audit/prompt.js'
import { tmKey } from '../../src/audit/rules/index.js'
import { translateFile, type TranslateOptions } from '../../src/commands/translate.js'
import { openJobsDb } from '../../src/jobs/db.js'
import { translateConfigHash } from '../../src/jobs/hash.js'
import { buildReviewPrompt } from '../../src/review/prompt.js'
import { openDb, upsertTm } from '../../src/storage/index.js'
import type { AuditEntry } from '../../src/types.js'
import { collect, entryOf, fakeEngine, fakeReview, makeWorkspace, ofType, parseFile, type Workspace } from '../commands/translate/helpers.js'

// existingTranslations: review. A locale whose approved strings are not
// reliable: what the memory holds is a draft or evidence, never an answer.

let ws: Workspace
let db: Database.Database
let jobsDb: Database.Database

const setRules = async (text: string) => {
  await mkdir(join(ws.home, 'config', 'locales'), { recursive: true })
  await writeFile(join(ws.home, 'config', 'locales', 'tr_TR.yaml'), text)
}

beforeEach(async () => {
  ws = await makeWorkspace()
  await setRules('schema: 5\nexistingTranslations: review\n')
  db = openDb(join(ws.home, 'tm.db'))
  jobsDb = openJobsDb(join(ws.home, 'jobs-test.db'))
  upsertTm(db, [
    { source: 'Save Changes', target: 'Değişiklikleri kaydet', locale: 'tr' },
    { source: 'One submission was deleted.', target: 'Bir gönderim silindi.', locale: 'tr' },
    { source: '%d submissions were deleted.', target: '%d gönderim silindi.', locale: 'tr' },
  ])
})
afterEach(async () => {
  db.close()
  jobsDb.close()
  await ws.cleanup()
})

const base = (overrides: Partial<TranslateOptions> = {}): TranslateOptions => ({
  file: ws.file, locale: 'tr', mode: 'pending', draftEngine: 'deepl', provider: 'claude', batchSize: 25, db, jobsDb,
  mcpConfigPath: join(ws.home, 'mcp.json'), ...overrides,
})

describe('translate', () => {
  it('has the reviewer judge a memory match, and asks the engine for nothing it holds', async () => {
    const engine = fakeEngine()
    const review = fakeReview()
    review.fuzzyKeys.add('One submission was deleted.')
    const { events, onProgress } = collect()
    const summary = await translateFile(base({ engine, review, onProgress }))

    expect(engine.calls.flat()).not.toContain('Save Changes')
    expect(engine.calls.flat()).not.toContain('One submission was deleted.')
    const asked = new Map(review.calls.flatMap((c) => c.inputs).map((i) => [i.key, i.drafts]))
    expect(asked.get('Save Changes')).toEqual(['Değişiklikleri kaydet'])
    expect(asked.get('One submission was deleted.')).toEqual(['Bir gönderim silindi.', '%d gönderim silindi.'])
    expect(summary).toMatchObject({ pending: 7, fromTm: 0, translated: 7, draftsFromTm: 2 })
    expect(ofType(events, 'tm-hit')).toEqual([{ type: 'tm-hit', count: 0 }])
    const after = await parseFile(ws.file)
    expect(entryOf(after, 'Save Changes').comments?.flag ?? '').not.toContain('fuzzy')
    expect(entryOf(after, 'One submission was deleted.').comments?.flag).toContain('fuzzy')
  })

  it('serves the review of a memory draft from the cache on the next run', async () => {
    await translateFile(base({ engine: fakeEngine(), review: fakeReview(), dryRun: true }))
    const review = fakeReview()
    await translateFile(base({ engine: fakeEngine(), review }))
    expect(review.calls).toHaveLength(0)
  })

  it.each([
    ['no draft engine', { draftEngine: 'none' }],
    ['no reviewer', { provider: 'none' }],
  ] as const)('writes a match fuzzy, and says why, with %s', async (_, choice) => {
    const summary = await translateFile(base({ ...choice, ...(choice === undefined || 'provider' in choice ? { engine: fakeEngine() } : {}) } as Partial<TranslateOptions>))
    expect(summary).toMatchObject({ fromTm: 2, fromTmFuzzy: 2 })
    expect(summary.draftsFromTm).toBeUndefined()
    const entry = entryOf(await parseFile(ws.file), 'Save Changes')
    expect(entry.msgstr).toEqual(['Değişiklikleri kaydet'])
    expect(entry.comments?.flag).toContain('fuzzy')
    expect(JSON.stringify(entry.comments)).toContain('from the translation memory, not reviewed')
  })

  it('fills from the memory as before without the setting', async () => {
    await setRules('schema: 5\n')
    const summary = await translateFile(base({ engine: fakeEngine(), review: fakeReview() }))
    expect(summary).toMatchObject({ fromTm: 2, translated: 5 })
    expect(summary.draftsFromTm).toBeUndefined()
  })
})

describe('review', () => {
  const entry = (msgid: string, msgstr: string): AuditEntry => ({ key: msgid, msgid, msgstr: [msgstr], comments: [], references: [], fuzzy: false })
  const entries = [entry('Font Size', 'Yazı Tipi Boyutu'), entry('Large', 'Large'), entry('Hide', 'Sakla')]
  const tm = new Map([['Font Size', 'Yazı Tipi Boyutu'], ['Large', 'Geniş'], ['Hide', 'Gizle']].map(([s, t]) => [tmKey(s!), [t!]] as const))
  const audit = async (noAi: boolean) => {
    const sent: { msgid: string; memory?: readonly string[]; hints: { rule: string }[] }[] = []
    const verdicts = await auditEntries({
      entries, tm, memoryExact: new Set(tm.keys()), locale: 'tr', nplurals: 2, glossary: [], mcpConfigPath: '', noAi,
      adjudicate: async (batch) => {
        sent.push(...batch)
        return batch.map((c) => ({ id: c.id, problem: false, categories: [], reason: 'ok' }))
      },
    })
    return { sent, verdicts }
  }

  it('sends the model what the memory would have settled, with the old wording shown', async () => {
    const { sent } = await audit(false)
    expect(sent.map((c) => c.msgid)).toEqual(['Font Size', 'Large', 'Hide'])
    expect(sent.map((c) => c.memory)).toEqual([['Yazı Tipi Boyutu'], ['Geniş'], ['Gizle']])
    expect(sent.flatMap((c) => c.hints.map((h) => h.rule))).not.toContain('tm-conflict')
  })

  it('neither repairs nor reports a difference from the memory on a rules-only run', async () => {
    const { verdicts } = await audit(true)
    expect(verdicts.some((v) => v.repairedBy === 'memory')).toBe(false)
    expect(verdicts.flatMap((v) => v.findings.map((f) => f.rule))).not.toContain('tm-conflict')
  })

  it('does not bring tm-conflict back when rules.enable names it', async () => {
    await setRules('schema: 5\nexistingTranslations: review\nrules:\n  enable: [tm-conflict]\n')
    const { sent } = await audit(false)
    expect(sent.flatMap((c) => c.hints.map((h) => h.rule))).not.toContain('tm-conflict')
  })
})

describe('the prompts', () => {
  it.each([true, false])('call the earlier translations unreliable, and nothing approved or authoritative (tools: %s)', (tools) => {
    for (const prompt of [buildAuditPrompt([], 'tr', 2, undefined, { tools }), buildReviewPrompt([], 'tr', 2, undefined, { tools })]) {
      expect(prompt).toContain('not reliable')
      expect(prompt).not.toMatch(/wording in it is already approved|authoritative|Prefer established usage|any of them is a correct answer/)
    }
  })

  // The draft review is keyed by this hash, so a run after rules fetch must
  // not be served what was judged under trust.
  it('move the key that draft reviews are cached under', async () => {
    const reviewed = translateConfigHash('tr')
    await setRules('schema: 5\n')
    expect(translateConfigHash('tr')).not.toBe(reviewed)
  })
})
