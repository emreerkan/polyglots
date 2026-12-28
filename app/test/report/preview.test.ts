import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { openJobsDb } from '../../src/jobs/db.js'
import { recordBatchFailure, startRun } from '../../src/jobs/runs.js'
import { logsDir, runLogStem } from '../../src/logs/paths.js'
import { secretsFile, serveSecretFile } from '../../src/paths.js'
import { buildReport, decodeReport, encodeReport, reportParts, REPORT_LIMIT_BYTES, summarize, withContact, type Report } from '../../src/report/build.js'
import { loadSecret } from '../../src/serve/session.js'

// What the page shows of a report before it is sent, and that it is all of it.

const START = Date.UTC(2026, 9, 17, 12)
const provider = { name: 'claude', version: '2', model: 'sonnet' }

/** A run with this text in its log, in the reason of a failure and in a debug file. */
function build(text: string, opts: { debug?: Record<string, string>; contact?: string; secrets?: string[] } = {}): Report {
  const db = openJobsDb()
  try {
    const run = startRun(db, { file: '/f/a.po', command: 'review', locale: 'tr', nplurals: 2, batchSize: 10, engine: 'claude' }, () => START)
    recordBatchFailure(db, { runId: run, batch: 1, attempt: 1, size: 10, phase: 'review', reason: text, ms: 1, final: true, at: START })
    const stem = runLogStem(START, run)
    mkdirSync(join(logsDir(), stem), { recursive: true })
    writeFileSync(join(logsDir(), `${stem}.jsonl`), `${JSON.stringify({ t: START, kind: 'note', text })}\n`)
    for (const [name, content] of Object.entries(opts.debug ?? { 'a.txt': text })) writeFileSync(join(logsDir(), stem, name), content)
    return buildReport(db, [run], { provider, ...(opts.contact === undefined ? {} : { contact: opts.contact }), ...(opts.secrets === undefined ? {} : { secrets: opts.secrets }) })
  } finally {
    db.close()
  }
}
const textOf = (report: Report): string => gunzipSync(encodeReport(report).body).toString('utf8')

/** Every text and number in a value. */
const leaves = (value: unknown): string[] =>
  typeof value === 'object' && value !== null ? Object.values(value).flatMap(leaves) : [String(value)]

describe('the parts of a report', () => {
  it('have everything in them that is in the report', () => {
    const report = decodeReport(encodeReport(build('<b>no</b> "quoted"', { contact: 'me' })).body)
    const shown = reportParts(report).map(({ name, text }) => `${name}\n${text}`).join('\n')
    // As it stands in the JSON of a record, or as the text of a file.
    const isShown = (leaf: string) => shown.includes(leaf) || shown.includes(JSON.stringify(leaf).slice(1, -1))
    expect(leaves(report).filter((leaf) => !isShown(leaf))).toEqual([])
    expect(leaves(report).length).toBeGreaterThan(15)
  })

  it('are those that the terminal lists, with the versions before them', () => {
    const report = build('x', { contact: 'me' })
    expect(reportParts(report).slice(1).map(({ name, bytes }) => ({ name, bytes }))).toEqual(summarize(report))
  })
})

describe('another contact line', () => {
  it('changes that line and nothing else', () => {
    const report = decodeReport(encodeReport(build('x', { contact: 'me' })).body)
    const { contact, ...rest } = withContact(report, 'you')
    expect(contact).toBe('you')
    expect({ ...rest, contact: 'me' }).toEqual(report)
    expect(withContact(report, undefined)).not.toHaveProperty('contact')
  })

  it('is redacted and cut as the first one is', () => {
    mkdirSync(dirname(secretsFile()), { recursive: true })
    writeFileSync(secretsFile(), 'DEEPL_API_KEY=SECRETKEY99\n')
    const report = withContact(build('x'), `a\tSECRETKEY99 tok-1234567890 ${'z'.repeat(300)}`, { secrets: ['tok-1234567890'] })
    expect(report.contact).toMatch(/^a \[redacted\] \[redacted\] z+$/)
    expect(report.contact).toHaveLength(200)
  })

  it('keeps the names of what was cut before', () => {
    const big = randomBytes(REPORT_LIMIT_BYTES).toString('hex')
    const first = encodeReport(build('x', { debug: { 'big.txt': big } }))
    expect(first.cut).toHaveLength(1)
    const again = encodeReport(withContact(decodeReport(first.body), 'me'))
    expect(again.cut).toEqual(first.cut)
    expect(decodeReport(again.body).cut).toEqual(first.cut)
    expect(again.body.length).toBeLessThanOrEqual(REPORT_LIMIT_BYTES)
  })
})

// What only the web interface has. None of it is written into a log, and a
// report is where it would do the most harm if that ever changed.
describe('the secrets of the web interface', () => {
  it('has neither the token of the page nor a code that signs in', () => {
    const token = randomBytes(32).toString('base64url')
    const code = randomBytes(24).toString('base64url')
    const text = textOf(build(`x-polyglots-session: ${token} and http://127.0.0.1:29118/auth?code=${code}&x=1`, { secrets: [token] }))
    expect(text).not.toContain(token)
    expect(text).not.toContain(code)
    expect(text).toContain('auth?code=[redacted]&x=1')
  })

  it('has the secret of the commands in none of the ways it can be written', () => {
    const secret = loadSecret(serveSecretFile())
    const forms = [secret.toString('hex'), secret.toString('base64'), secret.toString('base64url')]
    const text = textOf(build(forms.join(' ')))
    for (const form of forms) expect(text).not.toContain(form)
  })
})

// The server knows a file by its real path, and a home folder can be a link:
// the name in it would go out by the way that os.homedir() does not name.
it.skipIf(process.platform === 'win32')('has the real path of a linked home folder as ~ too', () => {
  const saved = process.env.HOME
  const dir = mkdtempSync(join(tmpdir(), 'polyglots-home-'))
  try {
    mkdirSync(join(dir, 'disk-of-zeynep'))
    symlinkSync(join(dir, 'disk-of-zeynep'), join(dir, 'link'))
    process.env.HOME = join(dir, 'link')
    expect(homedir()).toBe(join(dir, 'link'))
    const text = textOf(build(`could not open ${realpathSync.native(homedir())}/polyglots/a.po`))
    expect(text).not.toContain('zeynep')
    expect(text).toContain('could not open ~/polyglots/a.po')
  } finally {
    process.env.HOME = saved
    rmSync(dir, { recursive: true, force: true })
  }
})
