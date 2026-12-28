import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { secretsFile } from '../../src/paths.js'
import { eventForPage, textForPage } from '../../src/serve/page-text.js'

// What a run says went wrong, as it leaves for the page: a window can be on a
// screen that others see, and a run's words are often an agent's or a system's.

function store(secrets: Record<string, string>) {
  mkdirSync(join(process.env.POLYGLOTS_HOME!, 'config'), { recursive: true })
  writeFileSync(secretsFile(), Object.entries(secrets).map(([key, value]) => `${key}=${value}\n`).join(''))
}

afterEach(() => vi.unstubAllEnvs())

const of = (text: string, files?: string[]) => textForPage(files)(text)

describe('a path', () => {
  it.each([
    ["EACCES: permission denied, open '/Users/jane/polyglots/a-tr.po.part'", "EACCES: permission denied, open 'a-tr.po.part'"],
    ['cannot read "/Users/jane doe/My Files/a tr.po" now', 'cannot read "a tr.po" now'],
    ["open '/Users/o'brien/my files/a.po'", "open 'a.po'"],
    ['/srv/data/a.po: bad po syntax', 'a.po: bad po syntax'],
    ['error:/srv/data/a.po:12:3 (see /var/log/x.log).', 'error:a.po:12:3 (see x.log).'],
    ['at load (/srv/data/a.js:1:2)', 'at load (a.js:1:2)'],
    ['in /srv/my\\ files/a.po', 'in a.po'],
    ['ENOENT: C:\\Users\\Jane\\a.po is gone', 'ENOENT: a.po is gone'],
    ["open 'C:\\Users\\Jane Doe\\My Files\\a tr.po'", "open 'a tr.po'"],
    ['C:\\Program Files\\nodejs\\node.exe failed', 'node.exe failed'],
    ['at C:/Users/Jane/a.js:1:2', 'at a.js:1:2'],
    ['{"path":"C:\\\\Users\\\\Jane\\\\a.po"}', '{"path":"a.po"}'],
    ['\\\\server\\share\\jane\\a.po is gone', 'a.po is gone'],
    ['\\\\?\\C:\\Users\\Jane\\a.po is gone', 'a.po is gone'],
    ['at file:///Users/jane/dist/bin.js:3:4', 'at bin.js:3:4'],
    ['at file:///C:/Users/Jane%20Doe/bin%20one.js', 'at bin one.js'],
    ['no folder /srv/jane/polyglots/', 'no folder polyglots'],
    // Cut before it came here: what is left of the last folder is no file name.
    ['open /srv/projects/jan…', 'open …'],
  ])('is cut to the name of the file: %s', (text, shown) => {
    expect(of(text)).toBe(shown)
  })

  it('is cut also where it has spaces and no quotes, in the home folder and for a file of the run', () => {
    expect(of(`${homedir()}/a.po is gone`)).toBe('a.po is gone')
    const file = '/Volumes/My Disk/of jane/a tr.po'
    expect(of(`${file}: bad po syntax`, [file])).toBe('a tr.po: bad po syntax')
  })
})

describe('a key', () => {
  it('that is stored is masked wherever it is, whole or cut', () => {
    store({ DEEPL_API_KEY: '0a1b2c3d-1111-2222-3333-444455556666', OTHER_TOKEN: 'hunter2hunter2' })
    vi.stubEnv('OPENAI_API_KEY', 'only-in-the-shell')
    const shown = of('used 0a1b2c3d-1111-2222-3333-444455556666, hunter2hunter2, only-in-the-shell and 0a1b2c3d-11…')
    expect(shown).toBe('used [redacted], [redacted], [redacted] and [redacted]…')
  })

  it.each([
    ['Incorrect API key provided: sk-proj-Ab12Cd34Ef56Gh78Ij90.', 'Incorrect API key provided: [redacted].'],
    ['Incorrect API key provided: sk-ab12****************wxyz.', 'Incorrect API key provided: [redacted].'],
    ['key sk-proj-Ab1…', 'key [redacted]…'],
    ['key=AIzaSyA1234567890abcdefghijklmnopqrstu&x', 'key=[redacted]&x'],
    ['key AIzaSy…', 'key [redacted]…'],
    ['DeepL-Auth-Key 0a1b2c3d-1111-2222-3333-444455556666:fx was refused', 'DeepL-Auth-Key [redacted] was refused'],
    ['Authorization: Bearer abc.DEF-123_456~x/y+z==', 'Authorization: Bearer [redacted]'],
    ['https://x.test/v1?key=AIzaSyA1234567890abcdefghijklmnopqrstu', 'https://x.test/v1?key=[redacted]'],
  ])('of a known shape is masked: %s', (text, shown) => {
    expect(of(text)).toBe(shown)
  })
})

it.each([
  'GET https://translate.wordpress.org/projects/wp-plugins/woo/dev/tr/default/ answered 500',
  'see (https://translate.wordpress.org/api/projects/wp-plugins/x), then http://localhost:11434/api/tags',
  'wp-plugins/woo and wp/dev/admin: not found',
  'The placeholder %1$s/%2$s is missing, and so is /%s/ of </strong>',
  '3 batches failed in a row: You are out of quota. It comes back on 05/12/2026 at 10:30, 5/hour and/or 3 / 4.',
  'Run agy -p /usage to see it.',
  'sk-SK is no locale of sk-some-theme-with-a-long-name',
  'Bearer authentication failed',
  'a\\d+\\w is no pattern',
  'Type: Settings:fx',
])('leaves ordinary text alone: %s', (text) => {
  expect(of(text, ['/srv/a.po'])).toBe(text)
})

describe('an event', () => {
  const PATH = '/srv/jane/a.po'
  const t = 1

  it.each([
    [{ type: 'error', message: `${PATH}: no` }, { message: 'a.po: no' }],
    [{ type: 'warning', message: `${PATH}: no` }, { message: 'a.po: no' }],
    [{ type: 'stopping', cause: 'failed', message: `3 batches: ${PATH}` }, { message: '3 batches: a.po' }],
    [{ type: 'batch-failed', index: 1, size: 2, reason: `open ${PATH}` }, { index: 1, size: 2, reason: 'open a.po' }],
    [{ type: 'done', summary: { file: PATH, pending: 1, failed: `open ${PATH}` } }, { summary: { file: PATH, pending: 1, failed: 'open a.po' } }],
    [{ type: 'item-end', item: { file: PATH, input: 'a' }, outcome: { state: 'failed', reason: `open ${PATH}` } }, { item: { file: PATH, input: 'a' }, outcome: { state: 'failed', reason: 'open a.po' } }],
    [{ type: 'item-end', item: { file: PATH, input: 'a' }, outcome: { state: 'done', summary: { failed: PATH } } }, { outcome: { state: 'done', summary: { failed: 'a.po' } } }],
    [{ type: 'check', input: 'a', results: [{ input: 'a', state: 'unreachable', reason: PATH }] }, { results: [{ reason: 'a.po' }] }],
    [{ type: 'download', input: 'a', result: { state: 'failed', reason: PATH } }, { result: { reason: 'a.po' } }],
    [{ type: 'batch-end', rows: [{ input: 'a', end: { tally: 'failed', detail: PATH } }] }, { rows: [{ end: { detail: 'a.po' } }] }],
  ])('has what went wrong without a path: %j', (event, shown) => {
    expect(eventForPage({ t, ...event })).toMatchObject({ t, type: event.type, ...shown })
  })

  // What a catalogue says and what is to be posted are nobody's secret, and a
  // path in them is part of the text.
  it('has the strings and the message for the requester as they are', () => {
    const entries = { t, type: 'entries', entries: [{ key: 'k', msgid: 'in /etc/wp/x', outcome: 'flagged', text: '/etc/wp/x', reason: 'has /etc/wp/x' }] }
    expect(eventForPage(entries)).toBe(entries)
    const end = { t, type: 'batch-end', rows: [{ input: 'a', end: { tally: 'done', detail: 'ok', message: 'in /etc/wp/x' } }], replyUnits: [{ inputs: ['a'], message: 'in /etc/wp/x' }] }
    expect(eventForPage(end)).toEqual(end)
  })
})

// An error can be all that an agent has printed, and the server answers nothing
// else while it reads one.
it('takes no time over a very long text', () => {
  const began = performance.now()
  for (const piece of ['"/a', "'C:\\a ", '/a/b ', 'sk-aaaa', '\\\\a\\', '/', 'Bearer ', 'a:']) of(piece.repeat(300_000 / piece.length))
  expect(performance.now() - began).toBeLessThan(3000)
})
