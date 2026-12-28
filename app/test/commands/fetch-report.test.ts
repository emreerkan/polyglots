import { describe, expect, it } from 'vitest'
import { describeChecked, describeDownload, endOfJob, replyUnits, tallyLine, tallyOf } from '../../src/commands/fetch-report.js'
import { buildPairReport } from '../../src/review/message.js'
import type { TranslateSummary } from '../../src/commands/translate.js'
import type { ReviewSummary } from '../../src/types.js'

const translated = (patch: Partial<TranslateSummary> = {}): TranslateSummary => ({
  file: 'a.po',
  total: 10,
  pending: 0,
  fromTm: 2,
  translated: 5,
  fuzzy: 1,
  skipped: 0,
  ...patch,
})

describe('endOfJob: a translate line', () => {
  // The single-file summaries count drafts a locale rule changed; a batch line
  // that left them out read as a run the rules never touched.
  it('counts the drafts locale rules fixed, as the single-file summary does', () => {
    const end = endOfJob({ file: 'a.po', state: 'done', summary: translated({ fixedByRules: 3 }) }, 'me')
    expect(end).toEqual({ tally: 'done', detail: '5 translated, 1 fuzzy, 2 from TM, 3 fixed by locale rules' })
  })

  it('counts the fuzzy entries the memory filled', () => {
    const end = endOfJob({ file: 'a.po', state: 'done', summary: translated({ fromTmFuzzy: 2 }) }, 'me')
    expect(end.detail).toBe('5 translated, 3 fuzzy, 2 from TM')
  })

  it('says nothing about locale rules when none fixed anything', () => {
    const end = endOfJob({ file: 'a.po', state: 'done', summary: translated() }, 'me')
    expect(end.detail).toBe('5 translated, 1 fuzzy, 2 from TM')
  })
})

// A file with a batch given up still ends done, since the rest of it was
// worked. The detail is the only place on the table line that can say part
// of it was not, which the problem report offer below the table already
// counts as a failed batch.
describe('endOfJob: a file with a batch given up', () => {
  it('names the entries a translate skipped', () => {
    const end = endOfJob({ file: 'a.po', state: 'done', summary: translated({ skipped: 4 }) }, 'me')
    expect(end.tally).toBe('done')
    expect(end.detail).toBe('5 translated, 1 fuzzy, 2 from TM, 4 in failed batches')
  })

  const reviewed = (patch: Partial<ReviewSummary> = {}): ReviewSummary => ({
    file: 'a.po', locale: 'tr', total: 10, skipped: 0, reviewed: 10, problems: 0, needsReview: 1,
    approvable: 6, unreviewed: 3, repaired: 0, written: 0, pending: 0, byRule: {}, byGroup: {},
    ...patch,
  })

  it('names the entries a review could not review', () => {
    const summary = reviewed()
    const end = endOfJob({ file: 'a.po', state: 'done', summary }, 'me')
    expect(end.tally).toBe('done')
    expect(end.detail).toBe('10 reviewed, 1 flagged, 0 repaired, 3 in failed batches')
  })

  // A stopped review also has entries it never reached. The two counts are
  // different sets, so they must not read as near synonyms of each other.
  it('keeps the failed batches apart from the entries a stopped review never reached', () => {
    const end = endOfJob({ file: 'a.po', state: 'done', summary: reviewed({ reviewed: 5, pending: 5 }) }, 'me')
    expect(end).toEqual({ tally: 'stopped', detail: '5 reviewed, 1 flagged, 0 repaired, 3 in failed batches, 5 not reviewed yet' })
  })

  it('counts a run that gave up by itself as failed, with its reason and what is left', () => {
    const failed = '3 batches failed in a row: Usage limit reached.'
    expect(endOfJob({ file: 'a.po', state: 'done', summary: reviewed({ reviewed: 5, pending: 5, unreviewed: 0, failed }) }, 'me')).toEqual({ tally: 'failed', detail: `5 reviewed, 1 flagged, 0 repaired, 5 not reviewed yet: ${failed} Run it again to carry on.`, gaveUp: true })
    expect(endOfJob({ file: 'a.po', state: 'done', summary: translated({ skipped: 4, failed }) }, 'me')).toEqual({ tally: 'failed', detail: `5 translated, 1 fuzzy, 2 from TM, 4 in failed batches: ${failed} Run it again to carry on.`, gaveUp: true })
    // An agent's own words can end without a full stop.
    const bare = endOfJob({ file: 'a.po', state: 'done', summary: translated({ failed: '3 batches failed in a row: exit code 1' }) }, 'me')
    expect(bare.detail).toContain('exit code 1. Run it again to carry on.')
    const tally = tallyOf([bare, { tally: 'failed', detail: 'bad po' }, { tally: 'done', detail: '' }])
    expect(tally).toEqual({ done: 1, failed: 2, skipped: 0, stopped: 0, gaveUp: 1 })
    expect(tallyLine(tally)).toBe('1 done, 2 failed, 0 skipped. Run the same list again to carry on.')
    expect(tallyLine(tallyOf([{ tally: 'failed', detail: 'bad po' }]))).toBe('0 done, 1 failed, 0 skipped.')
  })

  it('names the failed batches on a stopped translate line', () => {
    const end = endOfJob({ file: 'a.po', state: 'done', summary: translated({ skipped: 4, stopped: 'stopped by the operator' }) }, 'me')
    expect(end).toEqual({ tally: 'stopped', detail: '5 translated, 1 fuzzy, 2 from TM, 4 in failed batches, stopped: stopped by the operator' })
  })
})

describe('describeDownload', () => {
  it('says what became of each export', () => {
    expect(describeDownload({ input: 'koji', file: '/x/a.po', state: 'fetched' })).toBe('saved')
    expect(describeDownload({ input: 'koji', file: '/x/a.po', state: 'kept' })).toBe('kept, already on disk')
    expect(describeDownload({ input: 'koji', state: 'failed', reason: 'export answered 500' })).toBe('failed: export answered 500')
  })
})

describe('describeChecked', () => {
  it("names a plugin's readme beside its code", () => {
    const code = { input: 'acme', state: 'ready' as const, type: 'wp-plugins' as const, slug: 'acme', branch: 'dev', count: 4 }
    const readme = { ...code, input: 'wp-plugins/acme/stable-readme', branch: 'stable-readme', count: 2 }
    expect(describeChecked([code], 'waiting')).toBe('plugin dev, 4 waiting or fuzzy')
    expect(describeChecked([code, readme], 'waiting')).toBe('plugin dev, 4 waiting or fuzzy + readme, 2 waiting or fuzzy')
  })
})

describe('replyUnits', () => {
  const slug = 'hakan-favorites-button-for-google'
  const review = (file: string, patch: Partial<ReviewSummary> = {}): ReviewSummary => ({
    file, locale: 'tr', total: 10, skipped: 0, reviewed: 10, problems: 5, needsReview: 1,
    approvable: 4, unreviewed: 0, repaired: 5, written: 10, pending: 0, byRule: {}, byGroup: { glossary: 5 },
    ...patch,
  })
  const row = (file: string, patch: Partial<ReviewSummary> = {}) => ({
    input: file,
    end: endOfJob({ file, state: 'done', summary: review(file, patch) }, 'emre'),
  })
  const code = `wp-plugins-${slug}-stable-tr.po`
  const readme = `wp-plugins-${slug}-stable-readme-tr.po`

  it('gives a plugin and its readme one unit with the pair’s message and summed counts', () => {
    const units = replyUnits([row(code, { repaired: 15, needsReview: 2, byGroup: { glossary: 15 } }), row(readme)], 'emre')
    expect(units).toHaveLength(1)
    expect(units[0]!.inputs).toEqual([code, readme])
    expect(units[0]!.message).toBe(
      buildPairReport(review(code, { repaired: 15, byGroup: { glossary: 15 } }), review(readme), 'emre'),
    )
    expect(units[0]!.review).toMatchObject({ locale: 'tr', repaired: 20, flagged: 3 })
  })

  it('pairs a plugin and its readme that were renamed, by the project in their headers', () => {
    const units = replyUnits([row('a.po', { projectPath: `wp-plugins/${slug}/stable` }), row('b.po', { projectPath: `wp-plugins/${slug}/stable-readme` })], 'emre')
    expect(units.map((u) => u.inputs)).toEqual([['a.po', 'b.po']])
    expect(units[0]!.message).toContain(`/projects/wp-plugins/${slug}/stable-readme/tr/default/?`)
    expect(units[0]).not.toHaveProperty('noLink')
  })

  it('says why a link is missing, and nothing of a review that has no message', () => {
    expect(replyUnits([row('a.po'), row(code), row(readme, { repaired: 0 })], 'emre').map((u) => u.noLink)).toEqual(['project', undefined])
    expect(replyUnits([row(code), row(readme)], '')[0]!.noLink).toBe('user')
    expect(replyUnits([row('a.po', { repaired: 0 })], 'emre')[0]).not.toHaveProperty('noLink')
  })

  it('keeps the readme’s place when it comes first, and still names the plugin first', () => {
    const units = replyUnits([row('wp-themes-foo-tr.po'), row(readme), row(code)], 'emre')
    expect(units.map((u) => u.inputs)).toEqual([['wp-themes-foo-tr.po'], [readme, code]])
    expect(units[1]!.message).toMatch(/^I fixed 5 entries in <a [^>]*>plugin<\/a>/)
    expect(units[1]!.review!.file).toBe(code)
  })

  it('does not pair a plugin with two code files in the batch', () => {
    const units = replyUnits([row(`wp-plugins-${slug}-dev-tr.po`), row(code), row(readme)], 'emre')
    expect(units.map((u) => u.inputs.length)).toEqual([1, 1, 1])
    expect(units[0]!.message).toMatch(/^I fixed 5 entries, which you can see/)
  })

  it('does not pair the same plugin in two locales', () => {
    const de = { input: `wp-plugins-${slug}-stable-readme-de.po`, end: endOfJob({ file: 'x', state: 'done', summary: review(`wp-plugins-${slug}-stable-readme-de.po`, { locale: 'de' }) }, 'emre') }
    expect(replyUnits([row(code), de], 'emre').map((u) => u.inputs.length)).toEqual([1, 1])
  })

  it('leaves both lines as they were when one review stopped part way', () => {
    const stopped = row(readme, { reviewed: 5, pending: 5 })
    const units = replyUnits([row(code), stopped], 'emre')
    expect(units).toEqual([{ inputs: [code], message: row(code).end.message, review: row(code).end.review }])
  })
})
