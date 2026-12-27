import { writeFileSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { main, type CliDeps } from '../../src/cli.js'
import type { ReviewOptions } from '../../src/commands/review.js'
import { translateFile, type TranslateOptions, type TranslateSummary } from '../../src/commands/translate.js'
import type { RunControl, RunState } from '../../src/run-control.js'
import type { ReviewSummary } from '../../src/types.js'
import { fakeEngine, samplePo } from '../commands/translate/helpers.js'

// `--control-file`: another program pauses, resumes and stops a run by
// writing one word to a file.

function sink() {
  return {
    isTTY: false,
    text: '',
    write(chunk: string) {
      this.text += chunk
      return true
    },
  }
}

let home: string
let savedEnv: NodeJS.ProcessEnv
let a: string
let b: string
let control: string

beforeEach(async () => {
  savedEnv = { ...process.env }
  home = await mkdtemp(join(tmpdir(), 'polyglots-cli-control-file-'))
  process.env.POLYGLOTS_HOME = home
  process.env.DEEPL_API_KEY = 'dpl-test-key-0123456789:fx'
  await mkdir(join(home, 'config'), { recursive: true })
  await writeFile(join(home, 'config', 'config.json'), JSON.stringify({ defaultLocale: 'tr', reviewProvider: 'none' }))
  a = join(home, 'a-tr.po')
  b = join(home, 'b-tr.po')
  control = join(home, 'control')
  await copyFile(samplePo, a)
  await copyFile(samplePo, b)
})

afterEach(async () => {
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key]
  Object.assign(process.env, savedEnv)
  await rm(home, { recursive: true, force: true, maxRetries: 3 })
})

async function run(argv: string[], deps: Omit<CliDeps, 'streams'> = {}) {
  const stdout = sink()
  const stderr = sink()
  const stdin = new PassThrough()
  stdin.end()
  const code = await main([...argv, `--control-file=${control}`], {
    env: { POLYGLOTS_ASCII: '0' },
    sendUsage: () => undefined,
    checkUpdate: async () => undefined,
    checkGlossary: async () => [],
    ...deps,
    streams: { stdin, stdout, stderr },
  })
  return { code, stdout: stdout.text, stderr: stderr.text }
}

const eventsIn = (text: string) =>
  text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as { type: string } & Record<string, unknown>)

// Writes the word from inside the run, and goes on once the run has heard it:
// what a page does while a batch is in flight, without a race in the test.
async function say(word: string, heard: RunState, of: RunControl | undefined) {
  writeFileSync(control, word)
  await vi.waitFor(() => expect(of?.state).toBe(heard), { timeout: 4_000 })
}

// The real translate, with an engine that says stop while it drafts batch 1.
function stoppedInFirstBatch() {
  const summaries: TranslateSummary[] = []
  const engine = fakeEngine()
  const translate = async (opts: TranslateOptions) => {
    const summary = await translateFile({
      ...opts,
      engine: {
        name: engine.name,
        translate: async (...args) => {
          await say('stop', 'stopping', opts.control)
          return engine.translate(...args)
        },
      },
    })
    summaries.push(summary)
    return summary
  }
  return { translate, engine, summaries }
}

describe('translate --control-file', () => {
  it('ends between batches on a stop, with what the batch in flight wrote', async () => {
    const { translate, engine, summaries } = stoppedInFirstBatch()
    const r = await run(['translate', a, '--batch-size', '2'], { translate })
    expect(r.code).toBe(3)
    expect(engine.calls).toHaveLength(1)
    expect(summaries).toEqual([expect.objectContaining({ translated: 2, stopped: 'stopped before batch 2' })])
    expect(await readFile(a, 'utf8')).toContain('[draft]')
    expect(r.stderr).toContain('Stopping after this batch.')
    expect(r.stderr).toContain('Stopped: stopped before batch 2')
  })

  it('tells whoever reads the events that it was heard, then how the run ended', async () => {
    const { translate } = stoppedInFirstBatch()
    const r = await run(['translate', a, '--batch-size', '2', '--json-events'], { translate })
    expect(r).toMatchObject({ code: 3, stderr: '' })
    const events = eventsIn(r.stdout)
    const types = events.map((e) => e.type)
    expect(types.filter((t) => t === 'stopping')).toHaveLength(1)
    expect(types.indexOf('stopping')).toBeLessThan(types.indexOf('batch-done'))
    expect(events.at(-2)).toMatchObject({ type: 'done', summary: { stopped: 'stopped before batch 2' } })
    expect(events.at(-1)).toMatchObject({ type: 'exit', code: 3 })
  })

  it('pauses and resumes', async () => {
    const r = await run(['translate', a, '--json-events'], {
      translate: async (opts) => {
        await say('pause', 'paused', opts.control)
        const gate = opts.control!.gate()
        writeFileSync(control, 'resume')
        expect(await gate).toBe('go')
        return translateFile({ ...opts, engine: fakeEngine() })
      },
    })
    expect(r.code).toBe(0)
    expect(eventsIn(r.stdout).map((e) => e.type)).toEqual(expect.arrayContaining(['paused', 'resumed', 'done']))
  })

  // A stop heard in a file's last batch ends that file as done, so without a
  // gate between the files the next one would open its run only to stop it.
  it('starts no other file once it was told to stop', async () => {
    const files: string[] = []
    const translate = async (opts: TranslateOptions): Promise<TranslateSummary> => {
      files.push(opts.file)
      await say('stop', 'stopping', opts.control)
      return { file: opts.file, total: 1, pending: 1, fromTm: 0, translated: 1, fuzzy: 0, skipped: 0 }
    }
    const r = await run(['translate', a, b], { translate })
    expect(files).toEqual([a])
    expect(r.code).toBe(3)
    expect(r.stderr).toContain(`Stopped: stopped before ${b}`)
    files.length = 0
    await rm(control)
    const events = await run(['translate', a, b, '--json-events'], { translate })
    expect(files).toEqual([a])
    expect(events).toMatchObject({ code: 3, stderr: '' })
  })
})

describe('review --control-file', () => {
  const summaryOf = (file: string): ReviewSummary => ({
    file,
    locale: 'tr',
    total: 1,
    skipped: 0,
    reviewed: 1,
    problems: 0,
    needsReview: 0,
    approvable: 1,
    unreviewed: 0,
    repaired: 0,
    written: 0,
    pending: 0,
    byRule: {},
    byGroup: {},
  })
  const files: string[] = []
  const reviewFile = async (opts: ReviewOptions) => {
    files.push(opts.file)
    await say('stop', 'stopping', opts.control)
    return summaryOf(opts.file)
  }
  beforeEach(() => void (files.length = 0))

  it('drives the control of one file, with and without events', async () => {
    const plain = await run(['review', a], { reviewFile })
    expect(plain.code).toBe(0)
    expect(plain.stderr).toContain('Stopping after this batch.')
    await rm(control)
    const r = await run(['review', a, '--json-events'], { reviewFile })
    expect(r).toMatchObject({ code: 0, stderr: '' })
    expect(eventsIn(r.stdout).filter((e) => e.type === 'stopping')).toHaveLength(1)
  })

  it('drives the one control several files share', async () => {
    const plain = await run(['review', a, b], { reviewFile })
    expect(plain.code).toBe(3)
    expect(files).toEqual([a])
    expect(plain.stderr).toContain('Stopping after the current batches.')
    await rm(control)
    const r = await run(['review', a, b, '--json-events'], { reviewFile })
    expect(r).toMatchObject({ code: 3, stderr: '' })
    const events = eventsIn(r.stdout)
    const stops = events.filter((e) => e.type === 'stopping')
    expect(stops).toHaveLength(1)
    // It is the person's own, which needs no word about it.
    expect(stops[0]).not.toHaveProperty('cause')
    expect(events.filter((e) => e.type === 'item-end').map((e) => (e.outcome as { state: string }).state)).toEqual(['done', 'stopped'])
  })
})
