import type Database from 'better-sqlite3'
import { configuredLocale } from '../../config.js'
import { isCounted } from '../../jobs/db.js'
import { openJobsDb } from '../../jobs/index.js'
import { parseRange } from '../../stats/page/model.js'
import { buildPayload } from '../../stats/payload.js'
import { isBusy } from '../../stats/server.js'
import type { StatsStatus } from '../api-types.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import { infoOf } from './locales.js'

// The statistics inside the page: the numbers that `polyglots stats` shows, of
// the locale that the page works in. The document that draws them is a file
// with no data in it, web/embed/stats/, served at /embed/stats/ for a frame
// (src/serve/server.ts says how it asks for the rest).
//
// Both routes only read, and take nothing from the page but one of four ranges.
// The locale is that of the settings and not a value of the request: the frame
// is made anew when it changes, and asks again.

/** Opened for each request, as every other reader of it does: a run of another process writes to it meanwhile. */
function read<T>(work: (db: Database.Database) => T): T {
  let db: Database.Database | undefined
  try {
    db = openJobsDb()
    return work(db)
  } catch (err) {
    // The document keeps the last numbers for this one, and asks again.
    if (isBusy(err)) throw new ApiError(503, 'The numbers cannot be read just now, because a run is writing them. Try again.')
    throw err
  } finally {
    db?.close()
  }
}

const localeOf = ({ services }: RequestContext): { locale?: string } => {
  const locale = configuredLocale(readConfig(services))
  return locale === undefined ? {} : { locale }
}

export const routes: Route[] = [
  {
    method: 'GET',
    path: '/api/stats',
    handler: (ctx) => {
      const only = localeOf(ctx)
      return read((db) => buildPayload(db, { range: parseRange(ctx.query.get('range')), now: new Date(), ...only }))
    },
  },
  {
    method: 'GET',
    path: '/api/stats/status',
    handler: (ctx): StatsStatus => {
      const { locale } = localeOf(ctx)
      const info = infoOf(locale)
      // Finished ones alone, as the numbers count no other.
      const hasRuns = read((db) => db.prepare(`SELECT 1 FROM run WHERE state = 'done' AND command IN ('review', 'translate') AND locale = coalesce(?, locale) AND ${isCounted(db)} LIMIT 1`).get(locale ?? null) !== undefined)
      return { ...(info === undefined ? {} : { locale: info }), hasRuns }
    },
  },
]
