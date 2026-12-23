import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { main } from '../../src/cli.js'
import type { AgentStatus } from '../../src/agent/discover.js'
import { download, type DataClient } from '../../src/data/download.js'
import { parseManifest } from '../../src/data/manifest.js'
import { configFile, dbFile } from '../../src/paths.js'
import { openDb } from '../../src/storage/db.js'
import { bytes, serve, type TestServer } from '../data/server.js'

const fixtures = fileURLToPath(new URL('../fixtures/data/', import.meta.url))

function sink(isTTY = false) {
  return { isTTY, text: '', write(chunk: string) { this.text += chunk; return true } }
}

let server: TestServer
let client: DataClient & { download: ReturnType<typeof vi.fn> }
let agents: AgentStatus[]
const configureAgent = vi.fn(async () => ({ server: { state: 'done' as const }, rules: { state: 'done' as const, file: 'settings.json' } }))

const usable = (provider: 'claude' | 'antigravity' | 'codex'): AgentStatus => ({ provider, usable: true }) as AgentStatus

// The glossary sync writes one row, as the real one does, without asking
// translate.wordpress.org.
const syncGlossary = vi.fn(async ({ locale }: { locale: string }) => {
  const db = openDb(dbFile())
  try {
    db.prepare('INSERT INTO glossary (locale, source_term, translation, updated_at) VALUES (?, ?, ?, ?)').run(locale, 'post', 'yazı', '2026-12-14')
  } finally {
    db.close()
  }
  return { entries: 1, kept: 0, removed: [] }
})

// Without `answers`, neither end is a terminal; with them, both are, and each
// answer is written only once its question is on stderr, the way a person at
// a terminal types: written up front, the first readline would take them all.
async function run(argv: string[], answers?: string[]) {
  const stdout = sink()
  const stdin = new PassThrough() as PassThrough & { isTTY?: boolean }
  const pending = [...(answers ?? [])]
  const stderr = {
    isTTY: answers !== undefined,
    text: '',
    write(chunk: string) {
      this.text += chunk
      if (chunk.includes('[y/N]')) {
        const next = pending.shift()
        if (next === undefined) stdin.end()
        else setImmediate(() => stdin.write(`${next}\n`))
      }
      return true
    },
  }
  if (answers !== undefined) stdin.isTTY = true
  else stdin.end()
  const code = await main(argv, {
    env: {},
    streams: { stdin, stdout, stderr },
    dataClient: client,
    discoverAgents: vi.fn(async () => agents) as never,
    syncGlossary: syncGlossary as never,
    checkUpdate: async () => undefined,
    checkGlossary: async () => [],
    configureAgent,
  })
  return { code, stdout: stdout.text, stderr: stderr.text }
}

const config = async () => JSON.parse(await readFile(configFile(), 'utf8')) as Record<string, unknown>

beforeEach(async () => {
  agents = [usable('claude')]
  syncGlossary.mockClear()
  configureAgent.mockClear()
  const gz = await readFile(join(fixtures, 'tr_TR.tmx.gz'))
  server = await serve({ '/tr_TR.tmx.gz': bytes(gz) })
  const index = JSON.parse(await readFile(join(fixtures, 'index.json'), 'utf8')) as { tm: Record<string, unknown>[] }
  index.tm[0]!.url = server.url('/tr_TR.tmx.gz')
  client = { manifest: async () => parseManifest(index), download: vi.fn(download) }
})

afterEach(async () => {
  await server.close()
})

describe('polyglots setup', () => {
  it('sets a fresh home up with --yes --json', async () => {
    const { code, stdout } = await run(['setup', '--locale', 'tr', '--yes', '--json'])
    expect(code).toBe(0)
    const report = JSON.parse(stdout) as { ready: boolean; locale: string; steps: { step: string; state: string }[] }
    expect(report.ready).toBe(true)
    expect(report.locale).toBe('tr')
    expect(report.steps.find((s) => s.step === 'memory')!.state).toBe('done')
    expect((await config()).defaultLocale).toBe('tr')
  })

  it('reports the memory as missing when nobody can be asked', async () => {
    const { code, stdout } = await run(['setup', '--locale', 'tr', '--json'])
    expect(code).toBe(0)
    const report = JSON.parse(stdout) as { steps: { step: string; state: string; fix?: string }[] }
    expect(report.steps.find((s) => s.step === 'memory')).toMatchObject({ state: 'missing', fix: 'polyglots tm fetch tr --yes' })
    expect(client.download).not.toHaveBeenCalled()
  })

  it('exits 1 with no usable agent and names doctor', async () => {
    agents = [{ provider: 'claude', usable: false, reason: 'not installed' } as AgentStatus]
    const { code, stdout } = await run(['setup', '--locale', 'tr', '--yes'])
    expect(code).toBe(1)
    expect(stdout).toContain('polyglots doctor')
  })

  // The temp home has no .gemini at all: a fresh agy with nothing done, which
  // is the state the docs used to leave a Windows user in.
  it('prints the filled-in antigravity steps when agy is installed but not set up', async () => {
    agents = [{ provider: 'antigravity', usable: false, path: '/opt/bin/agy', reason: 'antigravity is not set up' } as AgentStatus]
    const json = await run(['setup', '--locale', 'de', '--yes', '--json'])
    expect(json.code).toBe(1)
    const provider = (JSON.parse(json.stdout) as { steps: Array<{ step: string; fixSteps?: Array<{ command?: string; json?: string }> }> }).steps.find((s) => s.step === 'provider')!
    expect(provider.fixSteps?.[0]?.command).toContain(`agy mcp add --env POLYGLOTS_LOCALE=de polyglots "${process.execPath}"`)
    expect(provider.fixSteps?.[1]?.json).toContain('mcp(polyglots/glossary_lookup)')
    const text = await run(['setup', '--locale', 'de', '--yes'])
    expect(text.stdout).toContain('agy mcp add --env POLYGLOTS_LOCALE=de polyglots')
    expect(text.stdout).toContain(join('.gemini', 'antigravity-cli', 'settings.json'))
  })

  it('exits 2 with no locale anywhere, also with --json', async () => {
    const { code, stdout, stderr } = await run(['setup', '--json'])
    expect(code).toBe(2)
    expect(stderr).toContain('--locale')
    expect(stdout).toBe('')
  })

  it('names --locale once when defaultLocale is another locale', async () => {
    await run(['config', 'set', 'defaultLocale', 'de'])
    const { code, stdout } = await run(['setup', '--locale', 'tr', '--yes'])
    expect(code).toBe(0)
    expect(stdout).toContain('defaultLocale is de')
    expect(stdout.match(/pass --locale tr/g)).toHaveLength(1)
  })

  it('refuses --provider local', async () => {
    const { code } = await run(['setup', '--locale', 'tr', '--provider', 'local'])
    expect(code).toBe(2)
  })

  it('ends the text output with the next command', async () => {
    const { code, stdout } = await run(['setup', '--locale', 'tr', '--yes'])
    expect(code).toBe(0)
    const lines = stdout.trim().split('\n')
    expect(lines.at(-1)).toContain('polyglots review')
  })

  it('asks about the memory in a terminal, and a no skips it', async () => {
    const { code, stdout } = await run(['setup', '--locale', 'tr', '--json'], ['n', 'n'])
    expect(code).toBe(0)
    const report = JSON.parse(stdout) as { steps: { step: string; state: string }[] }
    expect(report.steps.find((s) => s.step === 'memory')!.state).toBe('skipped')
    expect(client.download).not.toHaveBeenCalled()
  })

  it('takes a closed input at the memory question as no answer, not a no', async () => {
    const { stdout } = await run(['setup', '--locale', 'tr', '--json'], [])
    const report = JSON.parse(stdout) as { steps: { step: string; state: string }[] }
    expect(report.steps.find((s) => s.step === 'memory')!.state).toBe('missing')
  })

  it('asks the usage question in a terminal without --yes', async () => {
    const { stderr } = await run(['setup', '--locale', 'tr'], ['n', 'y'])
    expect(stderr).toContain('usage-stats show')
    expect((await config()).usageStats).toBe(true)
  })

  it('does not ask the usage question with --yes', async () => {
    const { stderr } = await run(['setup', '--locale', 'tr', '--yes'], [])
    expect(stderr).not.toContain('usage-stats show')
    expect(existsSync(configFile()) ? (await config()).usageStats : undefined).toBeUndefined()
  })
})

// An agy that is installed with nothing set up: the temp home has no
// .gemini at all, so the plan has both the registration and the rules to do.
describe('polyglots setup: antigravity', () => {
  const agy = { provider: 'antigravity', usable: false, path: '/opt/bin/agy', reason: 'not set up' } as AgentStatus

  beforeEach(() => {
    agents = [agy]
  })

  it('makes the changes with --configure-agent, without asking', async () => {
    const { stderr } = await run(['setup', '--locale', 'tr', '--provider', 'antigravity', '--configure-agent', '--yes', '--json'])
    expect(configureAgent).toHaveBeenCalledTimes(1)
    expect(stderr).not.toContain('Make these changes')
  })

  it('does not take --yes as consent, and prints the steps instead', async () => {
    const { stdout } = await run(['setup', '--locale', 'tr', '--provider', 'antigravity', '--yes', '--json'])
    expect(configureAgent).not.toHaveBeenCalled()
    const report = JSON.parse(stdout) as { steps: { step: string; fixSteps?: unknown[] }[] }
    expect(report.steps.find((s) => s.step === 'provider')!.fixSteps).toHaveLength(2)
  })

  it('asks in a terminal, showing the changes first, and a yes makes them', async () => {
    const { stderr } = await run(['setup', '--locale', 'tr', '--provider', 'antigravity'], ['y', 'n', 'n'])
    expect(stderr).toContain('agy mcp add')
    expect(stderr).toContain('Make these changes now?')
    expect(configureAgent).toHaveBeenCalledTimes(1)
  })

  it('changes nothing on a no', async () => {
    await run(['setup', '--locale', 'tr', '--provider', 'antigravity'], ['n', 'n', 'n'])
    expect(configureAgent).not.toHaveBeenCalled()
  })
})
