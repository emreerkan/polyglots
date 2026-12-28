import { basename } from 'node:path'
import type Database from 'better-sqlite3'
import { discardDb, loadDb, loadSettings, Refusal, saveDb, saveSettings } from '../../glossary/editor/store.js'
import { readSettings } from '../../glossary/editor/settings.js'
import { liveRuns } from '../../jobs/runs.js'
import { jobsDbFile } from '../../paths.js'
import { isBusy } from '../../stats/server.js'
import { openDb } from '../../storage/db.js'
import { StaleGlossaryError } from '../../storage/glossary-edits.js'
import { readOnly } from '../../storage/read-only.js'
import type { Locale } from '../../types.js'
import type { GlossaryStatus } from '../api-types.js'
import { fieldsOf } from '../fields.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'
import { infoOf } from './locales.js'
import { comingFor, isRunGoing } from './setup-parts.js'
import { worksOf } from './setup-works.js'

// Owner: Statistics and Glossary in the shared design.
// The glossary editor inside the page: the routes that its document
// (web/embed/glossary/) reads and writes with, for the locale of the settings.
// What they do to the glossary is in src/glossary/editor/store.ts, which the
// server of `polyglots glossary edit` has too.
//
// The page sends no path and no name. The locale that it sends is not the one
// that is written to, which is always that of the settings: it says what the
// page shows, and a page that shows another writes nothing.
//
// The status of a refusal is what the document goes by:
//   400  rows that cannot be saved as they are
//   409  something else is at work on the glossary, or a run works with it: the same again, later
//   412  the glossary is not the one that the page has: it has to be loaded again
//   503  another program holds the database: the same again, later

// The write happens in the server's own thread, and everybody waits with it.
// The five seconds that the database takes by itself are too long for that, and
// the person has a button to try again.
const PATIENCE_MS = 1500

function inGlossary<T>(work: (db: Database.Database) => T): T {
  let db: Database.Database | undefined
  try {
    db = openDb()
    db.pragma(`busy_timeout = ${PATIENCE_MS}`)
    return work(db)
  } catch (err) {
    if (err instanceof Refusal) {
      const { problems } = err.extra
      throw new ApiError(err.status, Array.isArray(problems) ? `${err.message} ${problems.join('; ')}` : err.message)
    }
    if (err instanceof StaleGlossaryError) throw new ApiError(412, 'The glossary has changed since you opened it.')
    if (isBusy(err)) throw new ApiError(503, 'Another polyglots is writing to the glossary or the memory just now. Wait a moment, and try again.')
    throw err
  } finally {
    db?.close()
  }
}

const localeNow = (services: Services) => infoOf(readConfig(services).defaultLocale)

function localeOf(services: Services): Locale {
  const locale = localeNow(services)?.id
  if (locale === undefined) throw new ApiError(409, 'Choose your locale first.')
  return locale
}

/**
 * Refuses a write beside the work of the setup that it would meet. A file is
 * read into the database in one piece that can take seconds, by a process of
 * its own, and this write would hold up the whole server until then. A fetch
 * of this very glossary asks before it writes whether there are terms, and
 * gives way to them (setup-parts.ts); but it is what the person is waiting for,
 * and a first term that is saved beside it would leave them with that one alone.
 *
 * The published memory comes in small pieces, and the glossary of another
 * locale is none of this one's business.
 */
function refuseDuringWork(services: Services, locale: Locale): void {
  const { glossary, memory } = worksOf(services)
  const isFile = [glossary, memory].some((work) => work?.state === 'running' && work.from === 'file')
  if (isFile) throw new ApiError(409, 'A file is being added to your glossary or your memory just now. Wait for it to end, and try again.')
  if (glossary?.state === 'running' && glossary.locale === locale) {
    throw new ApiError(409, 'The glossary is being fetched from translate.wordpress.org just now. Wait for it to end, and try again.')
  }
}

const KINDS: Record<string, string> = { review: 'A review', translate: 'A translation', fetch: 'A fetch' }

/** Which run goes: one of this page, or one that a terminal has started. Without a name when it cannot be told. */
function runThatGoes({ jobs }: Services): string {
  const own = jobs.list().find((job) => job.endedAt === undefined)
  if (own !== undefined) return `${KINDS[own.kind] ?? 'A run'} of ${own.title} is going`
  const [other] = readOnly(jobsDbFile(), liveRuns, [])
  return other === undefined ? 'A run is going' : `${KINDS[other.command] ?? 'A run'} of ${basename(other.file)} is going in a terminal`
}

/**
 * Refuses a write while any run goes. A run takes its key for the verdicts from
 * the glossary at its start, and the AI looks terms up in the glossary as it is
 * at that moment (glossary_lookup in src/mcp/tools.ts). So what it decides
 * after a save would be made with the new terms and kept under the old ones,
 * and be given out again for a glossary that it was not made with. The setup
 * refuses a sync and a file for the same reason. An import into the editor
 * comes here too: its rows are changes of the page until they are saved.
 */
function refuseDuringRun(services: Services): void {
  if (!isRunGoing(services)) return
  throw new ApiError(409, `${runThatGoes(services)}, and it works with the glossary as it was when it began. Wait for it to end, or stop it, and try again.`)
}

/** Nothing in here waits between the first look and the end of the write, so no other work of the server can come between. */
const write =
  (work: (db: Database.Database, locale: Locale, body: unknown) => { stamp: string }) =>
  ({ services, body }: RequestContext): { stamp: string } => {
    const locale = localeOf(services)
    if (fieldsOf(body).locale !== locale) throw new ApiError(412, 'You work in another locale now than when you opened this glossary.')
    refuseDuringRun(services)
    refuseDuringWork(services, locale)
    // With the right to write from the first look on. One that asks for it only
    // when it writes is refused at once while another writes, without a wait,
    // and the pieces of a published memory come one after the other.
    const answer = inGlossary((db) => db.transaction(() => work(db, locale, body)).immediate())
    services.changes.tell('setup')
    return answer
  }

function status({ services }: RequestContext): GlossaryStatus {
  const locale = localeNow(services)
  if (locale === undefined) return { hasTerms: false, isComing: false }
  return { locale, hasTerms: (services.glossaryCount(locale.id) ?? 0) > 0, isComing: comingFor(services, locale.id).includes('glossary') }
}

export const routes: Route[] = [
  { method: 'GET', path: '/api/glossary/status', handler: status },
  {
    method: 'GET',
    path: '/api/glossary',
    handler: ({ services }) => {
      const locale = localeOf(services)
      return inGlossary((db) => loadDb(db, locale))
    },
  },
  { method: 'POST', path: '/api/glossary/save', handler: write(saveDb) },
  { method: 'POST', path: '/api/glossary/discard', handler: write(discardDb) },
  // How the table is shown, for every locale: the file that the command has too.
  { method: 'GET', path: '/api/glossary/settings', handler: () => loadSettings() },
  {
    method: 'PUT',
    path: '/api/glossary/settings',
    handler: ({ body }) => {
      const settings = readSettings(body)
      saveSettings(settings)
      return settings
    },
  },
]
