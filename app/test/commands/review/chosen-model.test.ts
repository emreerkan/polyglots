import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { antigravitySettingsFile } from '../../../src/agent/providers.js'
import { reviewFile } from '../../../src/commands/review.js'
import { loadConfig, saveConfig } from '../../../src/config.js'
import { configFile } from '../../../src/paths.js'
import { openJobsDb } from '../../../src/jobs/db.js'
import { openDb, replaceGlossary } from '../../../src/storage/index.js'
import type { ReviewProvider } from '../../../src/types.js'

// The model that was chosen in polyglots, end to end: what the agent is started
// with, and under which name its verdicts are kept. The two have to agree, and
// a choice of the model that was used all along must cost nothing. agy's own
// settings are read from the temporary home that the test setup makes.

const PO = `msgid ""
msgstr ""
"Language: tr\\n"
"Content-Type: text/plain; charset=UTF-8\\n"
"Plural-Forms: nplurals=2; plural=n > 1;\\n"

msgid "Save %s"
msgstr "Kaydet"

msgid "Cancel"
msgstr "İptal"
`
const ANSWER = { results: [1, 2].map((id) => ({ id, problem: false, categories: [], reason: 'ok' })) }
const OUTPUT = `${JSON.stringify({ type: 'result', is_error: false, status: 'SUCCESS', structured_output: ANSWER })}\n`

let dir: string
let bin: string
let db: Database.Database
let jobsDb: Database.Database

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'polyglots-chosen-model-'))
  writeFileSync(join(dir, 'plugin-tr.po'), PO)
  bin = join(dir, 'agent')
  writeFileSync(bin, `#!/usr/bin/env node
require('fs').appendFileSync(${JSON.stringify(join(dir, 'argv.jsonl'))}, JSON.stringify(process.argv.slice(2)) + '\\n')
process.stdin.resume().on('end', () => process.stdout.write(${JSON.stringify(OUTPUT)}))
`)
  chmodSync(bin, 0o755)
  db = openDb(join(dir, 'polyglots.db'))
  jobsDb = openJobsDb(join(dir, 'jobs.db'))
  replaceGlossary(db, 'tr', [{ sourceTerm: 'Settings', translation: 'Ayarlar', locale: 'tr' }])
})
afterEach(() => {
  db.close()
  jobsDb.close()
  rmSync(dir, { recursive: true, force: true })
})

const inAgy = (model: string): void => {
  const file = antigravitySettingsFile(homedir())
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ model }))
}
const modelsAsked = (): Array<string | undefined> => {
  const path = join(dir, 'argv.jsonl')
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').trim().split('\n').map((line) => {
    const argv = JSON.parse(line) as string[]
    return argv.includes('--model') ? argv[argv.indexOf('--model') + 1] : undefined
  })
}
const engines = (): string[] => jobsDb.prepare<[], { engine: string }>('SELECT DISTINCT engine FROM audit_verdict ORDER BY engine').all().map(({ engine }) => engine)
const review = (provider: ReviewProvider) => reviewFile({ file: join(dir, 'plugin-tr.po'), locale: 'tr', db, jobsDb, provider, bin })

describe('a review with the model that was chosen in polyglots', () => {
  it.each([
    ['claude', 'sonnet', 'claude:sonnet'],
    ['antigravity', 'gemini-4-hydrogen-low', 'antigravity:Gemini 4 Hydrogen (Low)'],
  ] as const)('starts %s with it, and keeps the verdicts under it', async (provider, model, engine) => {
    inAgy('Gemini 4 Neon (High)')
    saveConfig({ [provider]: { model } })
    await review(provider)
    expect(modelsAsked()).toEqual([model])
    expect(engines()).toEqual([engine])
  })

  it('asks nothing again when it is the model that agy used already', async () => {
    inAgy('Gemini 4 Hydrogen (Low)')
    await review('antigravity')
    expect(modelsAsked()).toEqual([undefined])
    saveConfig({ antigravity: { model: 'gemini-4-hydrogen-low' } })
    await review('antigravity')
    expect(modelsAsked()).toHaveLength(1)
  })

  it('is refused as a whole, with the reason, when the file names what is no model', async () => {
    mkdirSync(dirname(configFile()), { recursive: true })
    writeFileSync(configFile(), JSON.stringify({ codex: { model: '--help' } }))
    await expect(review('codex')).rejects.toThrow('The model "--help" cannot be used')
    expect(modelsAsked()).toEqual([])
    expect(jobsDb.prepare('SELECT count(*) AS n FROM run').get()).toEqual({ n: 0 })
    // The rest of the settings goes on working.
    expect(loadConfig().codex?.model).toBe('--help')
  })

  it('never answers with the verdicts of another model', async () => {
    inAgy('Gemini 4 Hydrogen (Low)')
    await review('antigravity')
    saveConfig({ antigravity: { model: 'gemini-4-neon-low' } })
    await review('antigravity')
    expect(modelsAsked()).toEqual([undefined, 'gemini-4-neon-low'])
    expect(engines()).toEqual(['antigravity:Gemini 4 Hydrogen (Low)', 'antigravity:Gemini 4 Neon (Low)'])
  })
})
