import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { openJobsDb } from '../../src/jobs/db.js'
import { recordBatchFailure, startRun } from '../../src/jobs/runs.js'
import { logsDir, runLogStem } from '../../src/logs/paths.js'
import { secretsFile } from '../../src/paths.js'
import { buildReport, encodeReport, oneLine, REPORT_INFLATED_LIMIT_BYTES, ReportTooLarge, type Report } from '../../src/report/build.js'

// What a security review of the report found going out: secrets in a form that
// is not the one that is stored, those that polyglots was never told of, and
// names in paths. And what a report of a very long debug run costs.

const START = Date.UTC(2026, 9, 17, 12)
const KEY = 'sk-proj-Ab3dEf6hIj9+Lm2/Op5q'

function build(files: Record<string, string>, opts: { home?: string; failed?: number[]; log?: string } = {}): Report {
  const db = openJobsDb()
  try {
    const run = startRun(db, { file: '/f/a.po', command: 'review', locale: 'tr', nplurals: 2, batchSize: 10, engine: 'claude' }, () => START)
    for (const batch of opts.failed ?? []) recordBatchFailure(db, { runId: run, batch, attempt: 2, size: 10, phase: 'review', reason: 'no', ms: 1, final: true, at: START })
    const stem = runLogStem(START, run)
    mkdirSync(join(logsDir(), stem), { recursive: true })
    writeFileSync(join(logsDir(), `${stem}.jsonl`), opts.log ?? '')
    Object.entries(files).forEach(([name, text], i) => {
      writeFileSync(join(logsDir(), stem, name), text)
      utimesSync(join(logsDir(), stem, name), START / 1000 + i, START / 1000 + i)
    })
    return buildReport(db, [run], { provider: { name: 'claude' }, ...(opts.home === undefined ? {} : { home: opts.home }) })
  } finally {
    db.close()
  }
}
const masked = (text: string, home?: string): string => build({ 'a.txt': text }, home === undefined ? {} : { home }).runs[0]!.debug[0]!.text

beforeEach(() => {
  mkdirSync(dirname(secretsFile()), { recursive: true })
  writeFileSync(secretsFile(), `OPENAI_API_KEY=${KEY}\n`)
})
afterEach(() => vi.unstubAllEnvs())

describe('a secret', () => {
  it.each(['GITHUB_TOKEN', 'AWS_SECRET', 'SMTP_PASSWORD', 'SSHPASS', 'ANTHROPIC_API_KEY', 'npm_config_token'])('of the environment is known by its name: %s', (name) => {
    vi.stubEnv(name, 'hunter2-hunter2')
    expect(masked('it is hunter2-hunter2.')).toBe('it is [redacted].')
  })

  // An ordinary word that is a value somewhere must not blank a report.
  it('is not a word that happens to be a value of the environment', () => {
    vi.stubEnv('EDITOR_THEME', 'settings')
    vi.stubEnv('SHORT_KEY', 'plugin')
    vi.stubEnv('KEYBOARD', 'translation')
    expect(masked('settings of the plugin translation')).toBe('settings of the plugin translation')
  })

  // SORT_KEY=descending made "Ascending" into "A[redacted]", and a local
  // database with the password "wordpress" the address of the translations.
  it('that is a plain word is masked where its name stands before it, and nowhere else', () => {
    vi.stubEnv('SORT_KEY', 'descending')
    vi.stubEnv('MYSQL_PASSWORD', 'wordpress')
    expect(masked('Ascending or descending on translate.wordpress.org')).toBe('Ascending or descending on translate.wordpress.org')
    expect(masked(`MYSQL_PASSWORD=wordpress\n{"MYSQL_PASSWORD": "wordpress"}\nMYSQL_PASSWORD: 'wordpress'`)).toBe(
      `MYSQL_PASSWORD=[redacted]\n{"MYSQL_PASSWORD": "[redacted]"}\nMYSQL_PASSWORD: '[redacted]'`,
    )
  })

  it('that is a long word is masked everywhere, as no word of a language is so long', () => {
    vi.stubEnv('DB_PASSWORD', 'correcthorsebatterystaple')
    expect(masked('it is correcthorsebatterystaple.')).toBe('it is [redacted].')
  })

  it('is found in an address, with either case of the escapes', () => {
    const encoded = encodeURIComponent(KEY)
    expect(encoded).toContain('%2B')
    expect(masked(`?key=${encoded}&k=${encoded.replaceAll('%2B', '%2b').replaceAll('%2F', '%2f')}`)).toBe('?key=[redacted]&k=[redacted]')
  })

  it('is found in base64, wherever it stands in what was encoded', () => {
    for (const before of ['', 'a', 'ab', 'abc', 'user:', '{"key":"']) {
      for (const after of ['', '\n', '"}', ' and more']) {
        for (const encoding of ['base64', 'base64url'] as const) {
          const text = masked(`x ${Buffer.from(before + KEY + after).toString(encoding)} y`)
          expect(text, before + after).toContain('[redacted]')
          // What is left at the ends decodes to nothing of it but a letter.
          for (const rest of text.split(/\[redacted\]|\s/)) expect(KEY).not.toContain(Buffer.from(rest, encoding).toString('latin1').slice(-3) || '\0')
        }
      }
    }
  })

  it.each(['\n', '\r\n', '\n    ', '  \n', '\\n', '\\r\\n'])('is found when a line break splits it: %j', (fold) => {
    for (const at of [3, 12, KEY.length - 2]) {
      expect(masked(`one\ntwo ${KEY.slice(0, at)}${fold}${KEY.slice(at)} three\nfour`)).toBe('one\ntwo [redacted] three\nfour')
    }
  })

  it.each([
    ['sk-ant-api03-AbCdEf123456789012', '[redacted]'],
    [`AIza${'Sy'.repeat(16)}`, '[redacted]'],
    ['0f1e2d3c-1111-2222-3333-444455556666:fx', '[redacted]'],
    ['Authorization: Bearer abcdef123456', 'Authorization: Bearer [redacted]'],
    ['authorization: bearer abcdef123456', 'authorization: bearer [redacted]'],
    ['Authorization: Basic dXNlcjpwYXNzd29yZA==', 'Authorization: Basic [redacted]'],
    ['via http://me:hunter2@proxy.test:8080/x', 'via http://[redacted]@proxy.test:8080/x'],
    ['"https:\\/\\/tok3n@git.test\\/x"', '"https:\\/\\/[redacted]@git.test\\/x"'],
  ])('that nobody has told polyglots of is known by its shape: %s', (text, expected) => {
    expect(masked(text)).toBe(expected)
  })

  it('is not an ordinary word after one of those', () => {
    const text = 'sk-SK bearer authentication, Basic authentication, basic translation, https://example.com/@user and mail me@example.com'
    expect(masked(text)).toBe(text)
  })
})

describe('a name in a path', () => {
  const HOME = '/Users/Zeynep Çelik'
  it.each([
    [`${HOME.normalize('NFD')}/a.po`, '~/a.po'],
    [`${HOME.normalize('NFC')}/a.po`, '~/a.po'],
    [`file://${encodeURI(HOME.normalize('NFC'))}/a.po`, 'file://~/a.po'],
    [`${encodeURI(HOME.normalize('NFD')).replace(/%../g, (escape) => escape.toLowerCase())}/a.po`, '~/a.po'],
    [`?path=${encodeURIComponent(HOME)}%2Fa.po`, '?path=~%2Fa.po'],
    ['cd /Users/Zeynep\\ Çelik/x', 'cd ~/x'],
    ['.claude/projects/-Users-Zeynep-Çelik-Sites-shop/1.jsonl', '.claude/projects/~-Sites-shop/1.jsonl'],
    ['.claude/projects/-Users-Zeynep--elik-Sites-shop/1.jsonl', '.claude/projects/~-Sites-shop/1.jsonl'],
  ])('is gone, however the home folder is written: %s', (text, expected) => {
    expect(masked(text, HOME)).toBe(expected)
  })

  it.each([
    ['/Users/mehmet/Sites/a.po', '/Users/someone/Sites/a.po'],
    ['open "/home/mehmet"', 'open "/home/someone"'],
    ['\u001b[31m/home/mehmet/a.po', '\u001b[31m/home/someone/a.po'],
    ['/mnt/home/mehmet/a.po', '/mnt/home/someone/a.po'],
    ['/Users/Mehmet Ali/a.po', '/Users/someone/a.po'],
    ['C:\\Users\\Mehmet Ali\\a.po', 'C:\\Users\\someone\\a.po'],
    ['c:/users/mehmet/a.po', 'c:/users/someone/a.po'],
    ['/c/Users/mehmet/a.po', '/c/Users/someone/a.po'],
  ])('of another person is gone too: %s', (text, expected) => {
    expect(masked(text, HOME)).toBe(expected)
  })

  it('is no word of an address or of a folder that nobody owns', () => {
    const text = 'https://example.com/home/about /Users/Shared/x C:\\Users\\Public\\x a non-root user, src/home/index.php'
    expect(masked(text, '/root')).toBe(text)
  })

  it('is gone from the home folder of the computer itself', () => {
    expect(masked(`${homedir()}/a.po`)).toBe('~/a.po')
  })
})

// They are taken out after the redaction elsewhere, and would put together again
// what they had kept apart.
it('a contact line has its key masked though an unseen character stands in it', () => {
  const db = openJobsDb()
  try {
    const run = startRun(db, { file: '/f/a.po', command: 'review', locale: 'tr', nplurals: 2, batchSize: 10, engine: 'claude' })
    const report = buildReport(db, [run], { provider: { name: 'claude', model: `m ${KEY.slice(0, 9)}\u200b${KEY.slice(9)}` }, contact: `me ${KEY.slice(0, 9)}\u202e${KEY.slice(9)}` })
    expect(report.contact).toBe('me [redacted]')
    expect(report.provider.model).toBe('m [redacted]')
  } finally {
    db.close()
  }
  expect(oneLine('a\u202eb\u200bc\u2066d\u{e0041}e\u0085f')).toBe('abcde f')
})

describe('the debug files of a long run', () => {
  const big = (letter: string) => letter.repeat(REPORT_INFLATED_LIMIT_BYTES / 2)

  it('are read as far as a report can go: the failed batches first, then the newest', () => {
    const report = build(
      { 'batch-001-attempt-1.prompt.txt': 'old', 'batch-002-attempt-1.prompt.txt': big('f'), 'batch-003-attempt-1.prompt.txt': big('m'), 'batch-004-attempt-1.prompt.txt': big('n') },
      { failed: [2] },
    )
    const [run] = report.runs
    const kept = Object.fromEntries(run!.debug.map(({ name, text }) => [name.slice(6, 9), text.length]))
    expect(kept).toEqual({ '001': 0, '002': REPORT_INFLATED_LIMIT_BYTES / 2, '003': 0, '004': REPORT_INFLATED_LIMIT_BYTES / 2 })
    const names = (cut: string[] | undefined) => cut!.map((name) => /batch-(\d+)/.exec(name)![1])
    expect(names(report.cut).sort()).toEqual(['001', '003'])
    // Said in what goes out, beside what was shortened after it.
    expect(names(encodeReport(report).cut)).toEqual(expect.arrayContaining(['001', '003']))
  })

  it('end in the mark of a cut, by which the start of a key is masked', () => {
    const text = `${'x'.repeat(REPORT_INFLATED_LIMIT_BYTES - 5)}${KEY}${'y'.repeat(100)}`
    const [file] = build({ 'a.txt': text }).runs[0]!.debug
    expect(file!.text.slice(-12)).toBe('x[redacted]…')
  })

  it('are not what makes a run log too large, which is said before it is read', () => {
    expect(() => build({}, { log: 'x'.repeat(2 * REPORT_INFLATED_LIMIT_BYTES + 1) })).toThrow(ReportTooLarge)
  })
})
