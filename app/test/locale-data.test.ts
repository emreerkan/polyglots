import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { glossaryCheckFile } from '../src/glossary/freshness.js'
import { openJobsDb } from '../src/jobs/db.js'
import { listLocaleData, LocaleDataRemovalError, localeDataCounts, removeLocaleData } from '../src/locale-data.js'
import { dbFile, jobsDbFile } from '../src/paths.js'
import { templateFile } from '../src/reply/templates.js'
import { localeRulesFile } from '../src/rules/load.js'
import { openDb } from '../src/storage/db.js'
import { DEFAULT_TUI_STATE, loadTuiState, saveTuiState } from '../src/tui/state.js'

const NOW = '2026-12-14T00:00:00Z'

// Every kind of row a locale can own, in both databases, with a count that
// differs per kind so a count read from the wrong table cannot pass. `extra`
// adds rows so two seeded locales never hold the same numbers either.
function seed(locale: string, extra = 0): void {
  const db = openDb()
  const tm = db.prepare('INSERT INTO tm (source, target, locale, context, updated_at) VALUES (?, ?, ?, ?, ?)')
  for (let i = 0; i < 3 + extra; i++) tm.run(`Settings ${i}`, `${locale} ${i}`, locale, '', NOW)
  const glossary = db.prepare('INSERT INTO glossary (locale, source_term, translation, updated_at) VALUES (?, ?, ?, ?)')
  for (let i = 0; i < 2 + extra; i++) glossary.run(locale, `term ${i}`, `${locale} term ${i}`, NOW)
  db.prepare("INSERT INTO glossary_edits (locale, kind, term, translation, created_at, updated_at) VALUES (?, 'add', 'x', 'y', ?, ?)").run(locale, NOW, NOW)
  const consistency = db.prepare("INSERT INTO consistency_cache (source_text, locale, scope, results_json, fetched_at) VALUES (?, ?, 'core', '[]', ?)")
  for (let i = 0; i < 4 + extra; i++) consistency.run(`s ${i}`, locale, NOW)
  db.close()

  const jobs = openJobsDb()
  jobs
    .prepare("INSERT INTO run (file, command, locale, nplurals, batch_size, engine, state, started_at) VALUES ('a.po', 'review', ?, 2, 100, 'e', 'done', 1)")
    .run(locale)
  const draft = jobs.prepare("INSERT INTO draft (src_hash, config_hash, locale, engine, text, at) VALUES (?, 'c', ?, 'e', 't', 1)")
  for (let i = 0; i < 5 + extra; i++) draft.run(`d${i}`, locale)
  const audit = jobs.prepare("INSERT INTO audit_verdict (src_hash, config_hash, locale, engine, problem, reason, categories, at) VALUES (?, 'c', ?, 'e', 0, '', '[]', 1)")
  for (let i = 0; i < 2 + extra; i++) audit.run(`a${i}`, locale)
  const draftVerdict = jobs.prepare("INSERT INTO draft_verdict (src_hash, draft_hash, config_hash, locale, engine, text, fuzzy, reason, at) VALUES (?, 'h', 'c', ?, 'e', 't', 0, '', 1)")
  for (let i = 0; i < 1 + extra; i++) draftVerdict.run(`v${i}`, locale)
  jobs.close()

  const rules = localeRulesFile(locale)
  mkdirSync(dirname(rules), { recursive: true })
  writeFileSync(rules, 'version: 1\n')
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value))
}

const count = (path: string, sql: string, ...args: unknown[]): number => {
  const db = path === dbFile() ? openDb() : openJobsDb()
  try {
    return (db.prepare(sql).get(...args) as { n: number }).n
  } finally {
    db.close()
  }
}

describe('locale data', () => {
  it('counts every kind of row for one locale and none of another\'s', () => {
    seed('tr')
    seed('de', 10)
    expect(localeDataCounts('tr')).toEqual({
      locale: 'tr',
      glossary: 2,
      glossaryEdits: 1,
      tm: 3,
      consistency: 4,
      drafts: 5,
      verdicts: 3,
      rulesFile: true,
      templates: false,
    })
  })

  it('reports zeros, and creates no database, when neither database exists', () => {
    expect(localeDataCounts('tr')).toEqual({
      locale: 'tr',
      glossary: 0,
      glossaryEdits: 0,
      tm: 0,
      consistency: 0,
      drafts: 0,
      verdicts: 0,
      rulesFile: false,
      templates: false,
    })
    expect(existsSync(dbFile())).toBe(false)
    expect(existsSync(jobsDbFile())).toBe(false)
  })

  it('removeLocaleData deletes the rows, the rules file, the check state and the wizard state, and keeps runs, templates and rules backups', () => {
    seed('tr')
    seed('de', 10)
    const backup = `${localeRulesFile('tr')}.bak-20261012`
    writeFileSync(backup, 'version: 1\n')
    const template = templateFile('tr', 'approved')
    mkdirSync(dirname(template), { recursive: true })
    writeFileSync(template, 'Thanks\n')
    writeJson(glossaryCheckFile(), { tr: { checkedAt: 1 }, de: { checkedAt: 2 } })
    saveTuiState({
      ...DEFAULT_TUI_STATE,
      wizard: { ...DEFAULT_TUI_STATE.wizard, locales: { tr: { skipped: [], confirmed: ['rules'] }, de: { skipped: ['memory'], confirmed: [] } } },
      recentLocales: ['de', 'tr', 'nl'],
    })
    expect(localeDataCounts('tr').templates).toBe(true)

    const removed = removeLocaleData('tr')

    expect(removed).toEqual({
      locale: 'tr',
      glossary: 2,
      glossaryEdits: 1,
      tm: 3,
      consistency: 4,
      drafts: 5,
      verdicts: 3,
      rulesFile: true,
      templates: true,
    })
    expect(localeDataCounts('tr')).toMatchObject({ glossary: 0, glossaryEdits: 0, tm: 0, consistency: 0, drafts: 0, verdicts: 0, rulesFile: false })
    expect(localeDataCounts('de')).toEqual({
      locale: 'de',
      glossary: 12,
      glossaryEdits: 1,
      tm: 13,
      consistency: 14,
      drafts: 15,
      verdicts: 23,
      rulesFile: true,
      templates: false,
    })
    expect(count(jobsDbFile(), "SELECT count(*) AS n FROM run WHERE locale = 'tr'")).toBe(1)
    expect(count(jobsDbFile(), "SELECT count(*) AS n FROM run WHERE locale = 'de'")).toBe(1)
    expect(existsSync(localeRulesFile('tr'))).toBe(false)
    expect(existsSync(backup)).toBe(true)
    expect(readFileSync(template, 'utf8')).toBe('Thanks\n')
    expect(JSON.parse(readFileSync(glossaryCheckFile(), 'utf8'))).toEqual({ de: { checkedAt: 2 } })
    const tui = loadTuiState()
    expect(Object.keys(tui.wizard.locales)).toEqual(['de'])
    expect(tui.recentLocales).toEqual(['de', 'nl'])
  })

  it('a variant locale (de/formal) is counted and removed by its own id', () => {
    seed('de')
    seed('de/formal', 1)
    expect(localeRulesFile('de/formal')).not.toBe(localeRulesFile('de'))
    expect(localeDataCounts('de/formal')).toMatchObject({ glossary: 3, tm: 4, drafts: 6, rulesFile: true })

    removeLocaleData('de/formal')

    expect(localeDataCounts('de/formal')).toMatchObject({ glossary: 0, tm: 0, drafts: 0, verdicts: 0, rulesFile: false })
    expect(localeDataCounts('de')).toMatchObject({ glossary: 2, glossaryEdits: 1, tm: 3, consistency: 4, drafts: 5, verdicts: 3, rulesFile: true })
  })

  it('tm_fts holds no row for the removed locale', () => {
    seed('tr')
    seed('de', 10)
    removeLocaleData('tr')
    // Every tm row's source starts "Settings", in both locales, so the index
    // answers for de's thirteen and nothing else. A stale index entry left
    // by a delete that bypassed the trigger would show as a rowid with no tm
    // row behind it.
    expect(count(dbFile(), "SELECT count(*) AS n FROM tm_fts WHERE tm_fts MATCH 'Settings'")).toBe(13)
    expect(
      count(dbFile(), "SELECT count(*) AS n FROM tm_fts f LEFT JOIN tm ON tm.id = f.rowid WHERE tm_fts MATCH 'Settings' AND (tm.id IS NULL OR tm.locale <> 'de')"),
    ).toBe(0)
    // The index's own integrity check fails if it disagrees with its content table.
    const db = openDb()
    try {
      expect(() => db.exec("INSERT INTO tm_fts(tm_fts) VALUES('integrity-check')")).not.toThrow()
    } finally {
      db.close()
    }
  })

  it('a stored id that is not canonical does not reach a real locale\'s rules file', () => {
    // tr_TR is not an id (tr is), but an older build, an import or a hand
    // edit can leave one in a table. localeRulesFile falls back to the id for
    // a locale not in the wp.org table, which names tr's own file, and on a
    // case-insensitive disk TR_tr names it too.
    seed('tr')
    const db = openDb()
    db.prepare("INSERT INTO glossary (locale, source_term, translation, updated_at) VALUES ('tr_TR', 'a', 'b', ?)").run(NOW)
    db.close()
    expect(localeDataCounts('tr_TR')).toMatchObject({ glossary: 1, rulesFile: false })
    expect(localeDataCounts('TR_tr').rulesFile).toBe(false)

    expect(removeLocaleData('tr_TR')).toMatchObject({ glossary: 1, rulesFile: false })
    expect(removeLocaleData('TR_tr').rulesFile).toBe(false)

    expect(existsSync(localeRulesFile('tr'))).toBe(true)
    expect(localeDataCounts('tr')).toMatchObject({ glossary: 2, rulesFile: true })
    expect(listLocaleData().map((l) => l.locale)).toEqual(['tr'])
  })

  it('leaves polyglots.db untouched when jobs.db cannot be changed', () => {
    seed('tr')
    // A jobs.db that is not a database: opening it throws, as a damaged or
    // foreign file would. The cache goes first so that this failure comes
    // before the memory is touched, and the error the person sees is true.
    rmSync(`${jobsDbFile()}-wal`, { force: true })
    rmSync(`${jobsDbFile()}-shm`, { force: true })
    writeFileSync(jobsDbFile(), 'not a database, not even close to one'.repeat(100))

    expect(() => removeLocaleData('tr')).toThrow()

    expect(localeDataCounts('tr')).toMatchObject({ glossary: 2, glossaryEdits: 1, tm: 3, consistency: 4, rulesFile: true })
  })

  // A count that read as zeros here would open a box saying nothing is
  // stored, and its y would then delete a memory nobody was shown.
  it('localeDataCounts throws when polyglots.db is there but cannot be read', () => {
    seed('tr')
    rmSync(`${dbFile()}-wal`, { force: true })
    rmSync(`${dbFile()}-shm`, { force: true })
    writeFileSync(dbFile(), 'not a database, not even close to one'.repeat(100))
    expect(() => localeDataCounts('tr')).toThrow()
  })

  // The databases are committed before the files are touched, so a failure
  // there is not "nothing happened", and the error must say so.
  it('says the databases were emptied when a file step fails after them', () => {
    seed('tr')
    // The rules file made a folder with something in it: rmSync of a folder
    // throws, as a file held open or a read-only folder would.
    const rules = localeRulesFile('tr')
    rmSync(rules)
    mkdirSync(rules)
    writeFileSync(`${rules}/x`, 'x')

    let error: unknown
    try {
      removeLocaleData('tr')
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(LocaleDataRemovalError)
    expect((error as LocaleDataRemovalError).databasesDone).toBe(true)
    expect(count(dbFile(), 'SELECT count(*) AS n FROM tm WHERE locale = ?', 'tr')).toBe(0)
  })

  // One file step failing must not keep the others from running: the app
  // drops the locale from its list after such a failure, and a tui.json
  // still holding it would bring it back on the next launch.
  it('still forgets the locale in tui.json when its rules file cannot be removed', () => {
    seed('tr')
    saveTuiState({ ...DEFAULT_TUI_STATE, recentLocales: ['tr', 'de'] })
    const rules = localeRulesFile('tr')
    rmSync(rules)
    mkdirSync(rules)
    writeFileSync(`${rules}/x`, 'x')
    expect(() => removeLocaleData('tr')).toThrow(LocaleDataRemovalError)
    expect(loadTuiState().recentLocales).toEqual(['de'])
  })

  it('says the databases were not done when the first one fails', () => {
    seed('tr')
    rmSync(`${jobsDbFile()}-wal`, { force: true })
    rmSync(`${jobsDbFile()}-shm`, { force: true })
    writeFileSync(jobsDbFile(), 'not a database, not even close to one'.repeat(100))
    let error: unknown
    try {
      removeLocaleData('tr')
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(LocaleDataRemovalError)
    expect((error as LocaleDataRemovalError).databasesDone).toBe(false)
  })

  it('removes nothing from a database that does not exist, and does not create it', () => {
    const rules = localeRulesFile('tr')
    mkdirSync(dirname(rules), { recursive: true })
    writeFileSync(rules, 'version: 1\n')
    expect(removeLocaleData('tr')).toMatchObject({ tm: 0, drafts: 0, rulesFile: true })
    expect(existsSync(dbFile())).toBe(false)
    expect(existsSync(jobsDbFile())).toBe(false)
  })

  it('listLocaleData lists locales with data, not one with only a recent entry', () => {
    seed('tr')
    seed('de/formal', 1)
    // Only a rules file: listed, it is the person's own work.
    const nl = localeRulesFile('nl')
    writeFileSync(nl, 'version: 1\n')
    writeFileSync(`${nl}.bak-20261012`, 'version: 1\n')
    // Only a draft: listed.
    const jobs = openJobsDb()
    jobs.prepare("INSERT INTO draft (src_hash, config_hash, locale, engine, text, at) VALUES ('x', 'c', 'fr', 'e', 't', 1)").run()
    jobs.close()
    // Only a run row, a recent entry and a template: not listed.
    saveTuiState({ ...DEFAULT_TUI_STATE, recentLocales: ['ja', 'tr'] })
    const template = templateFile('ja', 'approved')
    mkdirSync(dirname(template), { recursive: true })
    writeFileSync(template, 'x\n')
    const jobs2 = openJobsDb()
    jobs2
      .prepare("INSERT INTO run (file, command, locale, nplurals, batch_size, engine, state, started_at) VALUES ('a.po', 'review', 'es', 2, 100, 'e', 'done', 1)")
      .run()
    jobs2.close()

    const list = listLocaleData()

    expect(list.map((l) => l.locale)).toEqual(['de/formal', 'fr', 'nl', 'tr'])
    expect(list.find((l) => l.locale === 'nl')).toMatchObject({ tm: 0, rulesFile: true })
    expect(list.find((l) => l.locale === 'fr')).toMatchObject({ drafts: 1, rulesFile: false })
    expect(list.find((l) => l.locale === 'de/formal')).toMatchObject({ tm: 4, rulesFile: true })
  })

  it('listLocaleData is empty, and creates nothing, on a fresh home', () => {
    expect(listLocaleData()).toEqual([])
    expect(existsSync(dbFile())).toBe(false)
    expect(existsSync(dirname(localeRulesFile('tr')))).toBe(false)
  })
})
