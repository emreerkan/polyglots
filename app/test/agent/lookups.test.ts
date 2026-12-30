import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { runAgent } from '../../src/agent/run.js'
import type { AgentRunOptions } from '../../src/agent/providers.js'
import type { ReviewProvider } from '../../src/types.js'

// How often an agent has used the lookup tools, counted while it works. The
// stand-in finds the file for the count where the real agent's lookup server
// would be told of it, and writes to it as the server does (test/mcp/log.test.ts).

// So long that it never comes by itself.
const BY_HAND = 86_400_000

let dir: string
let mcpConfigPath: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'polyglots-lookups-'))
  mcpConfigPath = join(dir, 'mcp.json')
  writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers: { polyglots: { command: 'node', args: ['server.js'], env: { POLYGLOTS_LOCALE: 'tr' } } } }))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const FILE_OF: Record<ReviewProvider, string> = {
  claude: "JSON.parse(fs.readFileSync(argv[argv.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.polyglots.env.POLYGLOTS_LOOKUPS_FILE",
  codex: "JSON.parse(argv.find((a) => a.startsWith('mcp_servers.polyglots.env.POLYGLOTS_LOOKUPS_FILE=')).split('=').slice(1).join('='))",
  antigravity: 'process.env.POLYGLOTS_LOOKUPS_FILE',
}
const ANSWER: Record<ReviewProvider, string> = {
  claude: JSON.stringify({ structured_output: { ok: true } }),
  antigravity: JSON.stringify({ status: 'SUCCESS', structured_output: { ok: true } }),
  codex: `${JSON.stringify({ type: 'item.completed', item: { id: 'i', type: 'agent_message', text: '{"ok":true}' } })}\n${JSON.stringify({ type: 'turn.completed', usage: {} })}`,
}

// How often a run is made in this file, so that two side by side have a folder each.
let runs = 0

/**
 * Runs a stand-in that does this between its start and its answer. When the
 * file is looked at is up to the stand-in and not to a clock: `await tick()`
 * has it looked at once, and comes back after that. With a real interval a
 * machine under load looked in the middle of the work, or not at all.
 */
async function run(provider: ReviewProvider, work: string, opts: Partial<AgentRunOptions> = {}): Promise<number[]> {
  const own = join(dir, String(++runs))
  mkdirSync(own)
  const bin = join(own, 'agent')
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs')
const argv = process.argv.slice(2)
const look = () => fs.appendFileSync(${FILE_OF[provider]}, '.')
// Ends by itself, or a test that failed would leave it behind.
const until = async (path) => {
  for (const end = Date.now() + 15000; !fs.existsSync(path); await new Promise((resolve) => setTimeout(resolve, 5))) if (Date.now() > end) process.exit(1)
}
const told = () => until(${JSON.stringify(join(own, 'told'))})
let ticks = 0
const tick = async () => {
  const at = ${JSON.stringify(join(own, 'tick-'))} + ++ticks
  fs.writeFileSync(at, '')
  await until(at + '-done')
}
process.stdin.resume().on('end', async () => {
  ${work}
  process.stdout.write(${JSON.stringify(`${ANSWER[provider]}\n`)})
})
`)
  chmodSync(bin, 0o755)
  const counts: number[] = []
  const onLookups = (n: number): void => {
    counts.push(n)
    writeFileSync(join(own, 'told'), '')
  }
  // Taken over only while the call begins, which is when it sets its interval.
  const every = vi.spyOn(globalThis, 'setInterval')
  const ended = runAgent('prompt', {}, { provider, bin, mcpConfigPath, onLookups, lookupsEveryMs: BY_HAND, ...opts })
  const look = every.mock.calls.find(([, ms]) => ms === BY_HAND)?.[0]
  every.mockRestore()
  let isOver = false
  const over = ended.then(() => {}, () => {}).then(() => void (isOver = true))
  for (let n = 1; !isOver; ) {
    const at = join(own, `tick-${n}`)
    if (existsSync(at)) {
      look!()
      writeFileSync(`${at}-done`, '')
      n++
    }
    await Promise.race([over, new Promise((resolve) => setTimeout(resolve, 5))])
  }
  await ended
  return counts
}

describe('the lookups of an agent', () => {
  it.each(['claude', 'antigravity', 'codex'] as const)('are counted for %s while it works', async (provider) => {
    const told = await run(provider, 'look(); look(); await tick(); look(); await tick()')
    expect(told).toEqual([2, 3])
  })

  it('are told once for many, and not again while there is none', async () => {
    const told = await run('claude', 'for (let i = 0; i < 40; i++) look(); await tick(); await tick(); await tick()')
    expect(told).toEqual([40])
  })

  it('are told no more once it has answered', async () => {
    // The file goes with the call. A look at it after that would find none, and
    // tell of nothing where there was one.
    const told = await run('claude', 'look(); await told()', { lookupsEveryMs: 50 })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(told).toEqual([1])
  })

  // mcp.json is one file for every run on the machine, so what one run must not
  // see is told in the config of the call and never written into that file.
  it.each(['claude', 'antigravity', 'codex'] as const)('are the glossary alone for %s when the run asks for that', async (provider) => {
    const seen = join(dir, 'seen')
    const work = `fs.writeFileSync(${JSON.stringify(seen)}, String(${FILE_OF[provider].replaceAll('POLYGLOTS_LOOKUPS_FILE', 'POLYGLOTS_GLOSSARY_ONLY').replace('argv.find(', '(argv.find(').replace(".split('=')", " ?? '=null').split('=')")}))`
    const shared = readFileSync(mcpConfigPath, 'utf8')
    await run(provider, work, { glossaryOnly: true })
    expect(readFileSync(seen, 'utf8')).toBe('1')
    // With nobody counting too: no option may open the lookups again.
    await run(provider, work, { glossaryOnly: true, onLookups: undefined })
    expect(readFileSync(seen, 'utf8')).toBe('1')
    expect(readFileSync(mcpConfigPath, 'utf8')).toBe(shared)
    // And not from the run that this process may have been started by.
    vi.stubEnv('POLYGLOTS_GLOSSARY_ONLY', '1')
    onTestFinished(() => void vi.unstubAllEnvs())
    await run(provider, work)
    expect(readFileSync(seen, 'utf8')).not.toBe('1')
  })

  // Each of these is a line in the events of the run and a drawing of the page.
  it('are looked at every two seconds', async () => {
    const every = vi.spyOn(globalThis, 'setInterval')
    onTestFinished(() => every.mockRestore())
    const bin = join(dir, 'agent')
    writeFileSync(bin, `#!/usr/bin/env node\nprocess.stdin.resume().on('end', () => console.log(${JSON.stringify(ANSWER.claude)}))\n`)
    chmodSync(bin, 0o755)
    await runAgent('prompt', {}, { provider: 'claude', bin, mcpConfigPath, onLookups: () => {} })
    expect(every.mock.calls.map(([, ms]) => ms)).toEqual([2000])
  })

  // Two files side by side: each agent has a file of its own.
  it('are its own', async () => {
    const [one, other] = await Promise.all([run('claude', 'look(); await tick()'), run('codex', 'look(); look(); look(); await tick()')])
    expect([one, other]).toEqual([[1], [3]])
  })

  it('leave nothing behind, and the config of the run as it was', async () => {
    const before = readFileSync(mcpConfigPath, 'utf8')
    const seen = join(dir, 'seen')
    await run('claude', `fs.writeFileSync(${JSON.stringify(seen)}, ${FILE_OF.claude}); look()`)
    expect(readFileSync(mcpConfigPath, 'utf8')).toBe(before)
    expect(() => readFileSync(readFileSync(seen, 'utf8'))).toThrow(/ENOENT/)
  })

  // Nobody listens, so nothing is started for it.
  it('are not counted for nobody', async () => {
    const seen = join(dir, 'seen')
    const bin = join(dir, 'agent')
    writeFileSync(bin, `#!/usr/bin/env node\nrequire('fs').writeFileSync(${JSON.stringify(seen)}, String(process.env.POLYGLOTS_LOOKUPS_FILE))\nprocess.stdin.resume().on('end', () => console.log(${JSON.stringify(ANSWER.antigravity)}))\n`)
    chmodSync(bin, 0o755)
    await runAgent('prompt', {}, { provider: 'antigravity', bin, mcpConfigPath })
    expect(readFileSync(seen, 'utf8')).toBe('undefined')
  })

  it('cost no answer when the config cannot be read', async () => {
    await expect(run('claude', '', { mcpConfigPath: join(dir, 'nothing.json') })).resolves.toEqual([])
  })
})
