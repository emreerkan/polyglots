import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { openJobsDb } from '../../src/jobs/db.js'
import { endRun, startRun } from '../../src/jobs/runs.js'
import { answerFor, claimReport, SENDING_MS, settleReport, unanswered } from '../../src/report/answers.js'
import { findProblems } from '../../src/report/offer.js'

// Whether a run was reported or declined. It is what keeps a report from going
// out twice, so what is tested is mostly who comes second.

let dir: string
let path: string
let db: Database.Database

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'polyglots-answers-'))
  path = join(dir, 'jobs.db')
  db = openJobsDb(path)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function failedRun(): number {
  const id = startRun(db, { file: '/f/a.po', command: 'review', locale: 'tr', nplurals: 2, batchSize: 10, engine: 'claude' })
  endRun(db, id, 'failed')
  return id
}

describe('the answer about a run', () => {
  it('is taken once, by whoever comes first', () => {
    const run = failedRun()
    // Another process, as a second server has it.
    const other = openJobsDb(path)
    try {
      expect(claimReport(db, [run], 'sending')).toBe(true)
      expect(claimReport(other, [run], 'sending')).toBe(false)
      expect(claimReport(other, [run], 'declined')).toBe(false)
      expect(answerFor(other, [run])).toEqual({ state: 'sending' })
    } finally {
      other.close()
    }
  })

  it('is for all the runs of a report or for none', () => {
    const [a, b] = [failedRun(), failedRun()]
    expect(claimReport(db, [a], 'declined')).toBe(true)
    expect(claimReport(db, [a, b], 'sending')).toBe(false)
    expect(unanswered(db, [a, b])).toEqual([b])
    // Nothing to claim is no claim: an empty report must not go out.
    expect(claimReport(db, [], 'sending')).toBe(false)
  })

  it('keeps how a sending ended, and changes nothing that was not being sent', () => {
    const [a, b] = [failedRun(), failedRun()]
    claimReport(db, [a], 'sending')
    settleReport(db, [a], { state: 'sent', id: 'r1', cut: ['x'] })
    settleReport(db, [a], { state: 'lost', message: 'no', cut: [] })
    expect(answerFor(db, [a])).toEqual({ state: 'sent', id: 'r1', cut: ['x'] })
    claimReport(db, [b], 'declined')
    settleReport(db, [b], { state: 'sent', id: 'r2', cut: [] })
    expect(answerFor(db, [b])).toEqual({ state: 'declined' })
  })

  // The process that sent it is gone, and only the time tells.
  it('is not known when nothing came of a sending in time', () => {
    const run = failedRun()
    claimReport(db, [run], 'sending', () => 1000)
    expect(answerFor(db, [run], () => 1000 + SENDING_MS - 1)).toEqual({ state: 'sending' })
    expect(answerFor(db, [run], () => 1000 + SENDING_MS)).toEqual({ state: 'unknown' })
    // The clock was set back meanwhile.
    expect(answerFor(db, [run], () => 999)).toEqual({ state: 'unknown' })
    expect(claimReport(db, [run], 'sending')).toBe(false)
  })

  it('is no answer when it cannot be read, but still keeps a second one out', () => {
    const run = failedRun()
    claimReport(db, [run], 'sending')
    db.prepare("UPDATE problem_report SET state = 'sent', detail = '{'").run()
    expect(answerFor(db, [run])).toEqual({ state: 'unknown' })
    expect(unanswered(db, [run])).toEqual([])
  })

  it('keeps the terminal app from asking about the run again', () => {
    const [a, b] = [failedRun(), failedRun()]
    expect(findProblems(db, [a, b]).runIds).toEqual([a, b])
    claimReport(db, [a], 'declined')
    expect(findProblems(db, [a, b]).runIds).toEqual([b])
  })
})

// Opening it wrote the table, which failed for a file that can only be read and
// waited for a run that had it locked. Nobody has to write to ask.
describe('a jobs.db with no answer in it', () => {
  const tables = () => db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'problem_report'").all()

  it('has no table for one until there is one', () => {
    const run = failedRun()
    expect(answerFor(db, [run])).toBeUndefined()
    expect(findProblems(db, [run]).runIds).toEqual([run])
    expect(tables()).toEqual([])
    claimReport(db, [run], 'declined')
    expect(tables()).toHaveLength(1)
  })

  it('is read while another process writes to it', () => {
    const run = failedRun()
    const other = openJobsDb(path)
    try {
      other.exec('BEGIN IMMEDIATE')
      const third = openJobsDb(path)
      third.pragma('busy_timeout = 1')
      expect(unanswered(third, [run])).toEqual([run])
      third.close()
      other.exec('ROLLBACK')
    } finally {
      other.close()
    }
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is read when it can only be read', () => {
    const run = failedRun()
    chmodSync(path, 0o400)
    const read = openJobsDb(path)
    try {
      expect(unanswered(read, [run])).toEqual([run])
    } finally {
      read.close()
    }
  })
})
