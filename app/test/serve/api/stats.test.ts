import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveConfig, unsetConfig } from '../../../src/config.js'
import { openJobsDb } from '../../../src/jobs/db.js'
import { endRun, finishRun, startRun } from '../../../src/jobs/runs.js'
import type { Services } from '../../../src/serve/services.js'
import type { StatsPayload } from '../../../src/stats/page/model.js'
import { send } from '../helpers.js'
import { fakeServices, startApi, type Api } from '../services.js'

// The numbers of the statistics page, for the one locale that the page works in.

let api: Api
let services: Services

beforeEach(async () => {
  saveConfig({ defaultLocale: 'tr' })
  services = fakeServices()
  api = await startApi(services)
})
afterEach(() => api.server.close())

interface Ran {
  locale?: string
  command?: 'review' | 'translate'
  entries?: number
  daysAgo?: number
  ends?: 'done' | 'failed' | 'going'
  project?: string
  approved?: true
}
function ran({ locale = 'tr', command = 'review', entries = 10, daysAgo = 1, ends = 'done', project = 'Alpha', approved }: Ran = {}): void {
  const db = openJobsDb()
  const at = Date.now() - daysAgo * 86_400_000
  const id = startRun(db, { file: '/tmp/a.po', project, command, locale, nplurals: 2, batchSize: 25, engine: 'claude', ...(approved && { approved }) }, () => at)
  if (ends === 'done') finishRun(db, id, { entries, flagged: 1, repaired: 0, unreviewed: 2, approvable: 0, byCategory: {} }, () => at + 1000)
  if (ends === 'failed') endRun(db, id, 'failed')
  db.close()
}
const stats = async (query = ''): Promise<StatsPayload> => {
  const { status, value } = await api.get(`/api/stats${query}`)
  expect(status).toBe(200)
  return value
}
const status = async () => (await api.get('/api/stats/status')).value

describe('GET /api/stats', () => {
  it('counts the runs of the chosen locale and of no other', async () => {
    ran({ entries: 10 })
    ran({ entries: 700, locale: 'de', project: 'Beta' })
    ran({ command: 'translate', entries: 20 })
    ran({ command: 'translate', entries: 900, locale: 'de', project: 'Beta' })
    ran({ locale: 'de', ends: 'failed' })
    // Now, since a run from before the computer was started is not going.
    ran({ locale: 'de', ends: 'going', daysAgo: 0 })
    const tr = await stats()
    expect(tr).toMatchObject({
      range: 'all',
      review: { submissions: 1, entries: 10, incomplete: 0, running: 0, byProject: [{ project: 'Alpha' }] },
      translate: { runs: 1, entries: 20, skipped: 2 },
      recent: { entries: 10, drafted: 20 },
    })
    expect(tr.activity.map(({ entries }) => entries)).toEqual([10])
    saveConfig({ defaultLocale: 'de' })
    expect((await stats()).review).toMatchObject({ submissions: 1, entries: 700, incomplete: 1, running: 1 })
  })

  // The heading of the page goes by the status and the share image by the numbers.
  it.each(['tr', 'pt-br', 'nl/formal'])('names the locale as the heading does: %s', async (id) => {
    saveConfig({ defaultLocale: id })
    const { locale } = await status()
    expect((await stats()).locale).toEqual({ name: locale.name, code: locale.wp })
  })

  // Somebody who works with files alone needs none: each says its own.
  it('counts all of them while no locale is chosen', async () => {
    ran()
    ran({ locale: 'de' })
    unsetConfig('defaultLocale')
    const all = await stats()
    expect(all.review.submissions).toBe(2)
    expect(all).not.toHaveProperty('locale')
  })

  it('has the range that is asked for, and everything for one that there is not', async () => {
    ran({ daysAgo: 1 })
    ran({ daysAgo: 60 })
    expect((await stats('?range=30d')).review.submissions).toBe(1)
    expect(await stats("?range=30d'--")).toMatchObject({ range: 'all', review: { submissions: 2 } })
  })
})

describe('GET /api/stats/status', () => {
  it('says whether there is a run to count, and for which locale', async () => {
    expect(await status()).toEqual({ locale: { id: 'tr', wp: 'tr_TR', name: 'Turkish' }, hasRuns: false })
    ran({ locale: 'de' })
    ran({ ends: 'failed' })
    ran({ approved: true })
    expect((await status()).hasRuns).toBe(false)
    ran({ command: 'translate' })
    expect((await status()).hasRuns).toBe(true)
  })

  it('has no locale while none is chosen', async () => {
    unsetConfig('defaultLocale')
    expect(await status()).toEqual({ hasRuns: false })
  })
})

it('says to try again when the numbers cannot be read just now', async () => {
  const spy = vi.spyOn(Database.prototype, 'prepare').mockImplementation(() => { throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }) })
  try {
    for (const path of ['/api/stats', '/api/stats/status']) {
      const { status, value } = await api.get(path)
      expect([status, value.message]).toEqual([503, expect.stringMatching(/Try again/)])
    }
  } finally {
    spy.mockRestore()
  }
})

it('answers nobody without the session, and changes nothing', async () => {
  for (const path of ['/api/stats', '/api/stats/status']) {
    expect((await send(api.port, path)).status).toBe(401)
    expect((await api.post(path, {})).status).toBe(405)
  }
})
