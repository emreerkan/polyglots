import fs, { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ProviderRefusal } from '../../src/agent/agy-check.js'
import { main, type CliDeps } from '../../src/cli.js'
import { openJsonEvents } from '../../src/cli/json-events.js'
import { reviewFile, type ReviewOptions } from '../../src/commands/review.js'
import type { TranslateOptions, TranslateSummary } from '../../src/commands/translate.js'
import { openDb, replaceGlossary } from '../../src/storage/index.js'
import type { ReviewSummary } from '../../src/types.js'
import { VERSION } from '../../src/version.js'

type Line = { t: number; type: string } & Record<string, unknown>

function sink(isTTY: boolean) {
  return {
    isTTY,
    text: '',
    write(chunk: string) {
      this.text += chunk
      return true
    },
  }
}

// Every line must parse: a stray human line on the stream fails here.
const parse = (text: string): Line[] => {
  if (text === '') return []
  expect(text.endsWith('\n')).toBe(true)
  return text.slice(0, -1).split('\n').map((line) => JSON.parse(line) as Line)
}
const types = (lines: Line[]) => lines.map((l) => l.type)
const messages = (lines: Line[], type: string) => lines.filter((l) => l.type === type).map((l) => l.message)

const po = `msgid ""
msgstr ""
"Project-Id-Version: Themes - Koji\\n"
"Language: tr\\n"
"MIME-Version: 1.0\\n"
"Content-Type: text/plain; charset=UTF-8\\n"

msgid "Save"
msgstr "Kaydet"
`

// The last line without its stamp, which is all of it that varies.
const ending = (lines: Line[]) => {
  const { t: _t, ...rest } = lines.at(-1)!
  return rest
}

let home: string
let savedEnv: NodeJS.ProcessEnv
let a: string
let b: string

const config = (values: Record<string, unknown>) => writeFile(join(home, 'config', 'config.json'), JSON.stringify(values))

beforeEach(async () => {
  savedEnv = { ...process.env }
  home = await mkdtemp(join(tmpdir(), 'polyglots-cli-json-events-'))
  process.env.POLYGLOTS_HOME = home
  process.env.DEEPL_API_KEY = 'dpl-test-key-0123456789:fx'
  await mkdir(join(home, 'config'), { recursive: true })
  await config({ defaultLocale: 'tr' })
  a = join(home, 'a-tr.po')
  b = join(home, 'b-tr.po')
  await writeFile(a, po)
  await writeFile(b, po)
})

afterEach(async () => {
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key]
  Object.assign(process.env, savedEnv)
  await rm(home, { recursive: true, force: true, maxRetries: 3 })
})

async function run(argv: string[], deps: Omit<CliDeps, 'streams'> = {}, tty = false) {
  const stdout = sink(tty)
  const stderr = sink(tty)
  const stdin = new PassThrough() as PassThrough & { isTTY?: boolean; setRawMode?: (on: boolean) => void }
  const rawModes: boolean[] = []
  stdin.isTTY = tty
  stdin.setRawMode = (on) => void rawModes.push(on)
  stdin.end()
  const code = await main(argv, {
    // The glyphs are the same on every machine this runs on.
    env: { POLYGLOTS_ASCII: '0' },
    sendUsage: () => undefined,
    checkUpdate: async () => '99.0.0',
    checkGlossary: async () => [],
    ...deps,
    streams: { stdin, stdout, stderr },
  })
  return { code, stdout: stdout.text, stderr: stderr.text, rawModes }
}

const reviewSummary = (file: string, patch: Partial<ReviewSummary> = {}): ReviewSummary => ({
  file,
  locale: 'tr',
  total: 1,
  skipped: 0,
  reviewed: 1,
  problems: 1,
  needsReview: 0,
  approvable: 0,
  unreviewed: 0,
  repaired: 1,
  written: 1,
  pending: 0,
  byRule: {},
  byGroup: {},
  problemsFile: file.replace(/\.po$/, '-repaired.po'),
  ...patch,
})

// The events of a small run, in the order the real one sends them.
let nextRun = 41
const review = async (opts: ReviewOptions): Promise<ReviewSummary> => {
  const summary = reviewSummary(opts.file)
  const emit = opts.onProgress!
  opts.onRunStarted?.(nextRun++)
  opts.onWarn?.('Debug mode: prompts are saved')
  emit({ type: 'start', file: opts.file, total: 1, reviewable: 1 })
  emit({ type: 'batch-start', index: 1, of: 1, size: 1, at: 5 })
  emit({ type: 'entries', index: 1, entries: [{ key: 'k', msgid: 'Save\n"now"', outcome: 'repaired' }] })
  emit({ type: 'batch-done', index: 1, problems: 1, at: 9 })
  emit({ type: 'written', file: summary.problemsFile! })
  emit({ type: 'done', summary })
  return summary
}

const translate = async (opts: TranslateOptions): Promise<TranslateSummary> => {
  const summary: TranslateSummary = { file: opts.file, total: 1, pending: 1, fromTm: 0, translated: 1, fuzzy: 0, skipped: 0 }
  opts.onRunStarted?.(nextRun++)
  opts.onProgress!({ type: 'start', file: opts.file, total: 1, pending: 1 })
  opts.onProgress!({ type: 'warning', message: 'a draft lost its placeholder' })
  opts.onWarn?.('the run log could not be opened')
  opts.onProgress!({ type: 'done', summary })
  return summary
}

beforeEach(() => void (nextRun = 41))

const RUN = ['start', 'batch-start', 'entries', 'batch-done', 'written', 'done']

describe('openJsonEvents', () => {
  it('writes one stamped object a line to stdout', () => {
    const out = sink(false)
    const before = Date.now()
    const events = openJsonEvents(true, out)
    events.write({ type: 'one', text: 'a\nb' })
    events.write({ type: 'two' })
    const lines = parse(out.text)
    expect(lines).toMatchObject([{ type: 'one', text: 'a\nb' }, { type: 'two' }])
    expect(Object.keys(lines[0]!)[0]).toBe('t')
    expect(lines[0]!.t).toBeGreaterThanOrEqual(before)
  })

  it('appends to a file, creating its folder, and has each line there when write returns', () => {
    const out = sink(false)
    const file = join(home, 'jobs', '7', 'events.ndjson')
    openJsonEvents(file, out).write({ type: 'one' })
    expect(types(parse(readFileSync(file, 'utf8')))).toEqual(['one'])
    openJsonEvents(file, out).write({ type: 'two' })
    expect(types(parse(readFileSync(file, 'utf8')))).toEqual(['one', 'two'])
    expect(out.text).toBe('')
  })

  it('throws at once for a file it cannot write', () => {
    expect(() => openJsonEvents(join(a, 'events.ndjson'), sink(false))).toThrow()
  })

  // The batches are paid for: losing the view of a run must not fail it.
  it('does not throw into the run when the file goes away', async () => {
    const file = join(home, 'jobs', 'events.ndjson')
    const events = openJsonEvents(file, sink(false))
    await rm(join(home, 'jobs'), { recursive: true })
    expect(() => events.write({ type: 'late' })).not.toThrow()
  })
})

// A disk that is full takes the start of a line and no more. What came next was
// joined to it, and with it lost: when that was `exit`, a finished run was
// taken for one that broke off.
describe('an event that was written in part', () => {
  const { appendFileSync: real } = fs
  let full: boolean
  beforeEach(() => {
    full = false
    fs.appendFileSync = ((path: string, text: string) => {
      real(path, full ? text.slice(0, 9) : text)
      if (full) throw new Error('ENOSPC: no space left on device, write')
    }) as typeof real
    syncBuiltinESMExports()
  })
  afterEach(() => {
    fs.appendFileSync = real
    syncBuiltinESMExports()
  })

  it('does not take the next one with it, and is told once on stderr', () => {
    const file = join(home, 'events.ndjson')
    const err = sink(false)
    const events = openJsonEvents(file, sink(false), err)
    events.write({ type: 'one' })
    full = true
    events.write({ type: 'two' })
    events.write({ type: 'three' })
    full = false
    events.write({ type: 'exit', code: 0 })
    events.write({ type: 'after' })
    const whole = readFileSync(file, 'utf8').split('\n').flatMap((line) => {
      try {
        return [(JSON.parse(line) as Line).type]
      } catch {
        return []
      }
    })
    expect(whole).toEqual(['one', 'exit', 'after'])
    expect(err.text).toBe(`Could not write to ${file}: ENOSPC: no space left on device, write. The run goes on.\n`)
  })

  it('is told on the stderr of the command', async () => {
    const file = join(home, 'events.ndjson')
    const r = await run(['review', a, '--no-ai', `--json-events=${file}`], {
      reviewFile: async (opts) => {
        full = true
        return review(opts)
      },
    })
    expect(r).toMatchObject({ code: 0, stdout: '' })
    expect(r.stderr.split('\n')).toEqual([expect.stringContaining('ENOSPC'), ''])
  })
})

describe('review --json-events', () => {
  it('prints only JSON lines, from job to exit', async () => {
    const r = await run(['review', a, '--no-ai', '--json-events'], { reviewFile: review })
    expect(r.code).toBe(0)
    expect(r.stderr).toBe('')
    const lines = parse(r.stdout)
    expect(types(lines)).toEqual(['job', 'warning', 'run', 'warning', ...RUN, 'exit'])
    expect(lines[0]).toMatchObject({ pid: process.pid, version: VERSION, command: 'review' })
    expect(lines[1]!.message).toMatch(/^No locale rules for tr;/)
    expect(lines[2]).toMatchObject({ id: 41, file: a })
    expect(lines[3]!.message).toBe('Debug mode: prompts are saved')
    expect(lines[6]!.entries).toEqual([{ key: 'k', msgid: 'Save\n"now"', outcome: 'repaired' }])
    expect(lines.at(-2)).toMatchObject({ type: 'done', summary: reviewSummary(a) })
    expect(ending(lines)).toEqual({ type: 'exit', code: 0 })
    for (const line of lines) expect(line.t).toBeTypeOf('number')
  })

  it('writes to the file it is given and nothing to either stream', async () => {
    const file = join(home, 'jobs', '1', 'events.ndjson')
    const r = await run(['review', a, '--no-ai', `--json-events=${file}`], { reviewFile: review })
    expect(r).toMatchObject({ code: 0, stdout: '', stderr: '' })
    expect(types(parse(readFileSync(file, 'utf8')))).toEqual(['job', 'warning', 'run', 'warning', ...RUN, 'exit'])
  })

  it('turns the hints and warnings before the run into events, without glyphs or colour', async () => {
    await config({ reviewProvider: 'none' })
    const r = await run(['review', a, '--requester', 'someone', '--json-events'], { reviewFile: review }, true)
    expect(r.stderr).toBe('')
    const lines = parse(r.stdout)
    const said = messages(lines, 'warning')
    expect(said).toContain('reviewProvider is none, so this review runs the rules only, with no AI.')
    expect(said.some((m) => /^No reply template for tr, so --requester is not used/.test(String(m)))).toBe(true)
    expect(types(lines).lastIndexOf('warning')).toBeLessThan(types(lines).indexOf('start'))
    expect(types(lines).slice(-2)).toEqual(['done', 'exit'])
  })

  it('ends a stopped review with the code the process exits with', async () => {
    const reviewFile = async (opts: ReviewOptions) => {
      const summary = reviewSummary(opts.file, { pending: 1 })
      opts.onProgress!({ type: 'stopping', at: 1 })
      opts.onProgress!({ type: 'done', summary })
      return summary
    }
    const plain = await run(['review', a, '--no-ai'], { reviewFile })
    const r = await run(['review', a, '--no-ai', '--json-events'], { reviewFile })
    expect(r.code).toBe(plain.code)
    expect(ending(parse(r.stdout))).toEqual({ type: 'exit', code: r.code })
  })

  it('says a failure after done before the exit', async () => {
    const reviewFile = async (opts: ReviewOptions) => {
      opts.onProgress!({ type: 'done', summary: reviewSummary(opts.file) })
      throw new Error('disk full')
    }
    const r = await run(['review', a, '--no-ai', '--json-events'], { reviewFile })
    const lines = parse(r.stdout)
    expect(r.code).toBe(1)
    expect(types(lines).slice(-3)).toEqual(['done', 'error', 'exit'])
    expect(ending(lines)).toEqual({ type: 'exit', code: 1 })
  })

  // The real review, with the project's name and each translation as the page
  // of the web interface shows them.
  it('has the project, the reviewer and the translations of a real review', async () => {
    const db = openDb()
    replaceGlossary(db, 'tr', [{ locale: 'tr', sourceTerm: 'sidebar', translation: 'kenar çubuğu', partOfSpeech: 'noun' }])
    db.close()
    const real = (opts: ReviewOptions) =>
      reviewFile({
        ...opts,
        adjudicate: async (batch) => batch.map((c) => ({ id: c.id, problem: true, categories: ['meaning'], reason: 'wrong word', fix: ['Sakla'] })),
        mcpConfigPath: join(home, 'mcp.json'),
      })
    const lines = parse((await run(['review', a, '--json-events'], { reviewFile: real })).stdout)
    const start = lines.find((l) => l.type === 'start')!
    expect(start).toMatchObject({ project: 'Themes - Koji', reviewer: expect.stringMatching(/^claude/) })
    expect(lines.find((l) => l.type === 'entries')!.entries).toMatchObject([{ msgid: 'Save', outcome: 'repaired', text: 'Sakla', was: 'Kaydet' }])
    // The same words as in the header of the command.
    const plain = await run(['review', b, '--batch-size', '7'], { reviewFile: real })
    expect(plain.stdout + plain.stderr).toContain(String(start.reviewer))
  })

  // The real review, because the offer looks the run up in jobs.db.
  it('says what --send-report sent before the exit', async () => {
    const db = openDb()
    replaceGlossary(db, 'tr', [{ locale: 'tr', sourceTerm: 'sidebar', translation: 'kenar çubuğu', partOfSpeech: 'noun' }])
    db.close()
    let sent = 0
    const r = await run(['review', a, '--send-report', '--json-events'], {
      reviewFile: (opts) =>
        reviewFile({
          ...opts,
          adjudicate: async () => {
            throw new Error('claude exited with exit code 1')
          },
          mcpConfigPath: join(home, 'mcp.json'),
        }),
      providerVersion: async () => '2.0.0',
      sendReport: async () => {
        sent += 1
        return { ok: true, id: 'r-1' }
      },
    })
    expect(sent).toBe(1)
    expect(r.stderr).toBe('')
    const lines = parse(r.stdout)
    expect(types(lines).slice(-2)).toEqual(['warning', 'exit'])
    expect(types(lines).indexOf('done')).toBeLessThan(lines.length - 2)
    expect(ending(lines)).toEqual({ type: 'exit', code: r.code })
  })

  // How long a stop may take depends on the agent, and whoever ends a run that
  // does not stop has to know. A translate waits for its drafts too.
  it('names the agent with the run, of one file and of several, and none for a translate that drafts', async () => {
    await config({ defaultLocale: 'tr', reviewProvider: 'antigravity' })
    const runs = async (argv: string[]) => parse((await run([...argv, '--json-events'], { reviewFile: review, translate, checkProvider: async () => ({ signIn: { state: 'unknown', ms: 0 }, at: 0 }) })).stdout).filter((l) => l.type === 'run')
    expect(await runs(['review', a])).toMatchObject([{ provider: 'antigravity' }])
    expect(await runs(['review', a, b])).toMatchObject([{ provider: 'antigravity' }, { provider: 'antigravity' }])
    for (const line of await runs(['translate', a])) expect(line).not.toHaveProperty('provider')
    for (const line of await runs(['translate', a, b])) expect(line).not.toHaveProperty('provider')
    // Nobody is asked, so there is no answer to wait for (N-64).
    for (const argv of [['review', a, '--no-ai'], ['review', a, b, '--no-ai'], ['translate', a, '--draft-engine', 'none']]) {
      for (const line of await runs(argv)) expect(line).toMatchObject({ provider: 'rules' })
    }
    await config({ defaultLocale: 'tr', reviewProvider: 'none' })
    for (const argv of [['review', a], ['review', a, b]]) for (const line of await runs(argv)) expect(line).toMatchObject({ provider: 'rules' })
  })

  it('reads no keys, even on a terminal', async () => {
    const r = await run(['review', a, '--no-ai', '--json-events'], { reviewFile: review }, true)
    expect(r.rawModes).toEqual([])
  })

  it('ends with an error event and the same exit code when the run throws', async () => {
    const reviewFile = async () => {
      throw new Error('bad po syntax')
    }
    const plain = await run(['review', a, '--no-ai'], { reviewFile })
    const r = await run(['review', a, '--no-ai', '--json-events'], { reviewFile })
    expect(r.code).toBe(plain.code)
    expect(r.stderr).toBe('')
    expect(types(parse(r.stdout))).toEqual(['job', 'warning', 'error', 'exit'])
    expect(ending(parse(r.stdout))).toEqual({ type: 'exit', code: 1 })
    expect(messages(parse(r.stdout), 'error')).toEqual(['bad po syntax'])
  })

  it.each([
    ['a flag refused by polyglots', ['--batch-size', 'many'], /--batch-size/],
    ['a flag refused by commander', ['--no-such-flag'], /^unknown option '--no-such-flag'/],
  ])('says %s as an error event, exit 2', async (_name, extra, message) => {
    const r = await run(['review', a, '--json-events', ...extra], { reviewFile: review })
    expect(r.code).toBe(2)
    expect(r.stderr).toBe('')
    const lines = parse(r.stdout)
    expect(types(lines)).toEqual(['job', 'error', 'exit'])
    expect(ending(lines)).toEqual({ type: 'exit', code: 2 })
    expect(lines[1]!.message).toMatch(message)
  })

  it('says what moved out of config.json as an event after job', async () => {
    await config({ defaultLocale: 'tr', properNouns: { tr: ['Koji'] } })
    const r = await run(['review', a, '--no-ai', '--json-events'], { reviewFile: review })
    expect(r.stderr).toBe('')
    const lines = parse(r.stdout)
    expect(types(lines).slice(0, 2)).toEqual(['job', 'warning'])
    expect(lines[1]!.message).toMatch(/^Moved 1 proper noun for tr/)
  })

  // The value is optional, so the word after the flag is taken as the file:
  // the first catalogue would have had JSON appended to it.
  it('refuses a catalogue as its file and leaves it as it was', async () => {
    const r = await run(['review', '--json-events', a, b], { reviewFile: review })
    expect(r.code).toBe(2)
    expect(r.stdout).toBe('')
    expect(r.stderr).toContain('--json-events')
    expect(readFileSync(a, 'utf8')).toBe(po)
  })

  it('fails on stderr when the file cannot be written, before any run', async () => {
    let called = false
    const r = await run(['review', b, `--json-events=${join(a, 'x')}`], {
      reviewFile: async (opts) => {
        called = true
        return review(opts)
      },
    })
    expect(r.code).toBe(1)
    expect(r.stderr).not.toBe('')
    expect(called).toBe(false)
  })

  it('prints what it always did without the flag', async () => {
    const r = await run(['review', a, '--no-ai'], { reviewFile: review })
    expect(r.stderr.replaceAll(home, 'HOME')).toMatchInlineSnapshot(`
      "! No locale rules for tr; only the universal checks run. Fetch your locale team's file with: polyglots rules fetch tr, or start one with: polyglots rules edit tr
      polyglots review  HOME/a-tr.po
        locale  tr
        review  rules only
      ! Debug mode: prompts are saved
      Reviewing HOME/a-tr.po: 1 of 1 entries submitted
      ▰▰▰▰▰▰▰▰▰▰ batch 1/1  flagged 1
        A link is left out of the message: polyglots cannot tell which WordPress.org project the file is from.
      "
    `)
    expect(r.stdout.replaceAll(home, 'HOME')).toMatchInlineSnapshot(`
      "╭─ ✓ Reviewed ─────────────────────╮
      │  reviewed    1  0 not submitted  │
      │  flagged     1                   │
      │  approvable  0                   │
      │  repaired    1  0 left for you   │
      ╰──────────────────────────────────╯

      Message for the requester:
      I fixed 1 entry.

      › Wrote HOME/a-tr-repaired.po
      "
    `)
  })
})

describe('review --json-events with several files', () => {
  // `start` is a run's own event too, and one name for both would have a
  // reader count each file twice.
  it('writes the batch events under names of their own, and each run event with its item', async () => {
    const r = await run(['review', a, b, '--no-ai', '--parallel', '2', '--json-events'], { reviewFile: review }, true)
    expect(r.code).toBe(0)
    expect(r.stderr).toBe('')
    expect(r.rawModes).toEqual([])
    const lines = parse(r.stdout)
    expect(lines[0]!.type).toBe('job')
    expect(ending(lines)).toEqual({ type: 'exit', code: 0 })
    expect(types(lines).filter((t) => t === 'exit')).toHaveLength(1)
    for (const [file, id] of [[a, 41], [b, 42]] as const) {
      const item = { input: file, file }
      expect(lines).toContainEqual(expect.objectContaining({ type: 'run', id, file, item }))
      const own = lines.filter((l) => (l.item as { file?: string } | undefined)?.file === file)
      // Its warning came through onWarn, and names its file all the same (N-03).
      expect(types(own)).toEqual(['item-start', 'run', 'warning', ...RUN, 'item-end'])
      expect(own.every((l) => JSON.stringify(l.item) === JSON.stringify(item))).toBe(true)
      expect(own.find((l) => l.type === 'written')!.file).toBe(file.replace(/\.po$/, '-repaired.po'))
      expect(own.at(-1)!.outcome).toMatchObject({ file, state: 'done', summary: reviewSummary(file) })
    }
  })

  it('keeps the exit code, and a refusal is the reason its file ended with', async () => {
    const reviewFile = async () => {
      throw new ProviderRefusal('signed out')
    }
    const plain = await run(['review', a, b, '--no-ai'], { reviewFile })
    const r = await run(['review', a, b, '--no-ai', '--json-events'], { reviewFile })
    expect(r.code).toBe(plain.code)
    expect(r.stderr).toBe('')
    const lines = parse(r.stdout)
    expect(ending(lines)).toEqual({ type: 'exit', code: 1 })
    expect(lines.filter((l) => l.type === 'item-end').map((l) => l.outcome)).toEqual([
      { file: a, state: 'stopped', reason: 'signed out' },
      { file: b, state: 'stopped' },
    ])
    // Said as the reason, and once: b never met it.
    expect(messages(lines, 'error')).toEqual(['signed out'])
    expect(lines.find((l) => l.type === 'error')!.item).toEqual({ input: a, file: a })
    // Nobody asked for this stop.
    expect(lines.filter((l) => l.type === 'stopping')).toEqual([expect.objectContaining({ cause: 'refused' })])
    expect(types(lines).indexOf('error')).toBeLessThan(types(lines).indexOf('stopping'))
  })
})

describe('translate --json-events', () => {
  it('prints only JSON lines, from job to exit', async () => {
    const r = await run(['translate', a, '--json-events'], { translate }, true)
    expect(r.code).toBe(0)
    expect(r.stderr).toBe('')
    const lines = parse(r.stdout)
    expect(types(lines)).toEqual(['job', 'warning', 'run', 'start', 'warning', 'warning', 'done', 'exit'])
    expect(lines[0]).toMatchObject({ command: 'translate' })
    expect(ending(lines)).toEqual({ type: 'exit', code: 0 })
    expect(messages(lines, 'warning')).toEqual([expect.stringMatching(/^No locale rules/), 'a draft lost its placeholder', 'the run log could not be opened'])
  })

  it('writes to the file it is given and nothing to either stream', async () => {
    const file = join(home, 'events.ndjson')
    const r = await run(['translate', a, `--json-events=${file}`], { translate })
    expect(r).toMatchObject({ code: 0, stdout: '', stderr: '' })
    expect(types(parse(readFileSync(file, 'utf8')))).toEqual(['job', 'warning', 'run', 'start', 'warning', 'warning', 'done', 'exit'])
  })

  it('names a file that failed in an error event and goes on to the next', async () => {
    const r = await run(['translate', a, b, '--json-events'], {
      translate: async (opts) => {
        if (opts.file === a) throw new Error('bad po syntax')
        return translate(opts)
      },
    })
    expect(r.code).toBe(1)
    expect(r.stderr).toBe('')
    const lines = parse(r.stdout)
    expect(messages(lines, 'error')).toEqual([`${a}: bad po syntax`])
    expect(lines.find((l) => l.type === 'error')!.item).toEqual({ input: a, file: a })
    for (const type of ['run', 'start', 'done']) expect(lines.find((l) => l.type === type)!.item).toEqual({ input: b, file: b })
    expect(ending(lines)).toEqual({ type: 'exit', code: 1 })
    expect(types(lines).slice(-2)).toEqual(['done', 'exit'])
  })

  it('names the item of every run event when there are several files, as a review does', async () => {
    const r = await run(['translate', a, b, '--json-events'], { translate })
    const lines = parse(r.stdout)
    for (const file of [a, b]) {
      const own = lines.filter((l) => (l.item as { file?: string } | undefined)?.file === file)
      // The second warning came through onWarn (N-03).
      expect(types(own)).toEqual(['run', 'start', 'warning', 'warning', 'done'])
      for (const line of own) expect(line.item).toEqual({ input: file, file })
    }
  })

  it('adds no item for one file, which needs none', async () => {
    const r = await run(['translate', a, '--json-events'], { translate })
    expect(parse(r.stdout).filter((l) => 'item' in l)).toEqual([])
  })

  it('ends a stopped run with done and exit code 3', async () => {
    const r = await run(['translate', a, '--json-events'], {
      translate: async (opts) => {
        const summary: TranslateSummary = { file: a, total: 1, pending: 1, fromTm: 0, translated: 0, fuzzy: 0, skipped: 0, stopped: 'stopped before batch 2' }
        opts.onProgress!({ type: 'done', summary })
        return summary
      },
    })
    expect(r.code).toBe(3)
    expect(r.stderr).toBe('')
    expect(ending(parse(r.stdout))).toEqual({ type: 'exit', code: 3 })
    expect(parse(r.stdout).at(-2)).toMatchObject({ type: 'done', summary: { stopped: 'stopped before batch 2' } })
  })

  it('ends a run that gave up by itself with exit code 1, and says nothing beside the events', async () => {
    const failed = '3 batches failed in a row: Usage limit reached.'
    const translated = await run(['translate', a, '--json-events'], {
      translate: async () => ({ file: a, total: 1, pending: 1, fromTm: 0, translated: 0, fuzzy: 0, skipped: 0, failed }),
    })
    const reviewed = await run(['review', a, '--json-events'], {
      reviewFile: async () => ({ file: a, locale: 'tr', total: 9, skipped: 0, reviewed: 9, problems: 0, needsReview: 0, approvable: 0, unreviewed: 0, repaired: 0, written: 0, pending: 9, byRule: {}, byGroup: {}, failed }),
    })
    for (const r of [translated, reviewed]) {
      expect([r.code, r.stderr]).toEqual([1, ''])
      expect(ending(parse(r.stdout))).toEqual({ type: 'exit', code: 1 })
    }
  })

  // The question would be human text on stderr, and nobody is reading it.
  it('asks nothing before --all, even on a terminal: it needs --yes', async () => {
    const r = await run(['translate', a, '--all', '--json-events'], { translate }, true)
    expect(r.code).toBe(2)
    expect(r.stderr).toBe('')
    expect(messages(parse(r.stdout), 'error')[0]).toMatch(/^--all requires --yes/)
  })

  it('prints what it always did without the flag', async () => {
    const r = await run(['translate', a], { translate })
    expect(r.stderr.replaceAll(home, 'HOME')).toMatchInlineSnapshot(`
      "! No locale rules for tr; only the universal checks run. Fetch your locale team's file with: polyglots rules fetch tr, or start one with: polyglots rules edit tr
      polyglots translate  HOME/a-tr.po
        locale  tr
        draft   deepl
        review  claude
      Translating HOME/a-tr.po: 1 of 1 entries selected
      ! a draft lost its placeholder
      ! the run log could not be opened
      "
    `)
    expect(r.stdout.replaceAll(home, 'HOME')).toMatchInlineSnapshot(`
      "╭─ ✓ Done ────────╮
      │  translated  1  │
      │  from TM     0  │
      │  fuzzy       0  │
      │  skipped     0  │
      ╰─────────────────╯
      › Open HOME/a-tr.po in your .po editor to review.
      "
    `)
    expect(existsSync(join(home, 'events.ndjson'))).toBe(false)
  })
})
