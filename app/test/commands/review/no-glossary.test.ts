import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { openDb } from '../../../src/storage/index.js'
import { reviewFile } from '../../../src/commands/review.js'
import { openJobsDb } from '../../../src/jobs/db.js'

// A review with no glossary stops before any agent, and the message names
// setup first: it is the one command that leaves the locale ready, and the
// person who meets this error has usually skipped it.

let home: string
let db: Database.Database
let jobs: Database.Database

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'polyglots-review-no-glossary-'))
  db = openDb(join(home, 'polyglots.db'))
  jobs = openJobsDb(join(home, 'jobs.db'))
  await writeFile(join(home, 'a.po'), 'msgid ""\nmsgstr ""\n"Language: tr\\n"\n\nmsgid "Save"\nmsgstr "Kaydet"\n')
})

afterEach(async () => {
  db.close()
  jobs.close()
  await rm(home, { recursive: true, force: true })
})

it('names polyglots setup when the glossary is missing', async () => {
  await expect(
    reviewFile({ file: join(home, 'a.po'), locale: 'tr', db, jobsDb: jobs, provider: 'claude', mcpConfigPath: join(home, 'mcp.json'), adjudicate: async () => [], onWarn: () => {} }),
  ).rejects.toThrow(
    'No cached glossary for locale "tr". Set the locale up with: polyglots setup --locale tr (or only the glossary: polyglots glossary sync --locale tr)',
  )
})
