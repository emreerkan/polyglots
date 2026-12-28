import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { runAgent } from '../../src/agent/run.js'
import type { AgentRunOptions } from '../../src/agent/providers.js'
import type { ReviewProvider } from '../../src/types.js'

// How often an agent has used the lookup tools, counted while it works. The
// stand-in finds the file for the count where the real agent's lookup server
// would be told of it, and writes to it as the server does (test/mcp/log.test.ts).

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

/** Runs a stand-in that does this between its start and its answer. */
async function run(provider: ReviewProvider, work: string, opts: Partial<AgentRunOptions> = {}, isFast = true): Promise<number[]> {
  const bin = join(dir, `agent-${provider}`)
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs')
const argv = process.argv.slice(2)
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const look = () => fs.appendFileSync(${FILE_OF[provider]}, '.')
process.stdin.resume().on('end', async () => {
  ${work}
  process.stdout.write(${JSON.stringify(`${ANSWER[provider]}\n`)})
})
`)
  chmodSync(bin, 0o755)
  const told: number[] = []
  await runAgent('prompt', {}, { provider, bin, mcpConfigPath, onLookups: (n) => told.push(n), ...(isFast ? { lookupsEveryMs: 100 } : {}), ...opts })
  return told
}

describe('the lookups of an agent', () => {
  it.each(['claude', 'antigravity', 'codex'] as const)('are counted for %s while it works', async (provider) => {
    const told = await run(provider, 'look(); look(); await wait(400); look(); await wait(400)')
    expect(told).toEqual([2, 3])
  })

  it('are told once for many, and not again while there is none', async () => {
    const told = await run('claude', 'for (let i = 0; i < 40; i++) look(); await wait(600)')
    expect(told).toEqual([40])
  })

  it('are told no more once it has answered', async () => {
    // The file goes with the call. A look at it after that would find none, and
    // tell of nothing where there was one.
    const told = await run('claude', 'look(); await wait(500)')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(told).toEqual([1])
  })

  // Each of these is a line in the events of the run and a drawing of the page.
  it('are looked at every two seconds', async () => {
    const every = vi.spyOn(globalThis, 'setInterval')
    onTestFinished(() => every.mockRestore())
    await run('claude', '', {}, false)
    expect(every.mock.calls.map(([, ms]) => ms)).toEqual([2000])
  })

  // Two files side by side: each agent has a file of its own.
  it('are its own', async () => {
    const [one, other] = await Promise.all([run('claude', 'look(); await wait(400)'), run('codex', 'look(); look(); look(); await wait(400)')])
    expect([one.at(-1), other.at(-1)]).toEqual([1, 3])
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
