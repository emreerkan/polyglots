import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { antigravityPlan, applyAntigravitySetup, type AntigravityApplyDeps } from '../../src/agent/antigravity-setup.js'
import { ANTIGRAVITY_RULES, type ProbeExec } from '../../src/agent/providers.js'

// Every case builds its own home under the system temp folder, and agy is a
// fake exec: the real ~/.gemini is shared with the person's own Gemini tools,
// and a real agy mcp add would change it.

let root: string
let home: string
let node: string
let server: string

const dir = () => join(home, '.gemini', 'antigravity-cli')
const settingsFile = () => join(dir(), 'settings.json')
const settings = () => JSON.parse(readFileSync(settingsFile(), 'utf8')) as Record<string, unknown>
const backups = () => (existsSync(dir()) ? readdirSync(dir()).filter((f) => f.startsWith('settings.json.polyglots-bak-')) : [])

function agySettings(content: unknown): void {
  mkdirSync(dir(), { recursive: true })
  writeFileSync(settingsFile(), typeof content === 'string' ? content : JSON.stringify(content, null, 2))
}

function agyMcp(content: unknown): void {
  mkdirSync(join(home, '.gemini', 'config'), { recursive: true })
  writeFileSync(join(home, '.gemini', 'config', 'mcp_config.json'), JSON.stringify(content))
}

const plan = (locale = 'de', launch = { command: node, args: [server] }) =>
  antigravityPlan({ home, locale, launch, platform: 'linux', realpath: (p) => p })

function deps(over: Partial<AntigravityApplyDeps> = {}) {
  const exec = vi.fn<ProbeExec>(async () => ({ code: 0, stdout: '', stderr: '', timedOut: false }))
  return { exec, home, bin: '/opt/bin/agy', env: { PATH: '/opt/bin' }, now: () => new Date('2026-12-23T10:15:30.123Z'), ...over } as AntigravityApplyDeps & {
    exec: typeof exec
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'polyglots-agy-apply-'))
  home = join(root, 'home')
  mkdirSync(home)
  node = join(root, 'node')
  server = join(root, 'server.js')
  writeFileSync(node, '')
  writeFileSync(server, '')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('applyAntigravitySetup: the server', () => {
  it('runs the planned agy mcp add with the found agy, and reports it done', async () => {
    const d = deps()
    const result = await applyAntigravitySetup(plan('de_DE'), d)
    expect(d.exec).toHaveBeenCalledTimes(1)
    const [bin, args, opts] = d.exec.mock.calls[0]!
    expect(bin).toBe('/opt/bin/agy')
    expect(args).toEqual(['mcp', 'add', '--env', 'POLYGLOTS_LOCALE=de-de', 'polyglots', node, server])
    expect(opts.env).toEqual({ PATH: '/opt/bin' })
    expect(result.server.state).toBe('done')
  })

  // agy mcp add is "add or update": it replaces the entry of the same name,
  // so a registration for another locale needs no remove first.
  it('registers again over a stale locale with the one add', async () => {
    agyMcp({ mcpServers: { polyglots: { command: node, args: [server], env: { POLYGLOTS_LOCALE: 'tr' } } } })
    const d = deps()
    const result = await applyAntigravitySetup(plan('de'), d)
    expect(d.exec.mock.calls.map((c) => c[1].slice(0, 2))).toEqual([['mcp', 'add']])
    expect(result.server.state).toBe('done')
  })

  it('runs nothing when the server is registered for this locale', async () => {
    agyMcp({ mcpServers: { polyglots: { command: node, args: [server], env: { POLYGLOTS_LOCALE: 'de' } } } })
    const d = deps()
    const result = await applyAntigravitySetup(plan('de'), d)
    expect(d.exec).not.toHaveBeenCalled()
    expect(result.server.state).toBe('skipped')
  })

  it('reports a failed add with what agy said', async () => {
    const d = deps({ exec: vi.fn<ProbeExec>(async () => ({ code: 1, stdout: '', stderr: 'flag provided but not defined', timedOut: false })) })
    const result = await applyAntigravitySetup(plan(), d)
    expect(result.server.state).toBe('failed')
    expect(result.server.detail).toContain('flag provided but not defined')
  })

  // A registration of a Node that vanishes when the shell closes would read
  // as done today and start no tools after the next reboot.
  it('does not register a per-shell Node, and says why', async () => {
    const perShell = join(root, 'fnm_multishells', '123_456', 'bin', 'node')
    const d = deps()
    const p = antigravityPlan({ home, locale: 'de', launch: { command: perShell, args: [server] }, platform: 'linux', realpath: (x) => x })
    const result = await applyAntigravitySetup(p, d)
    expect(d.exec).not.toHaveBeenCalled()
    expect(result.server.state).toBe('failed')
    expect(result.server.detail).toContain('exists only while this shell is open')
  })

  it('does not register a polyglots run from the npx cache, and says to install it', async () => {
    const cached = join(root, '.npm', '_npx', '0a1b2c', 'node_modules', 'polyglots', 'dist', 'mcp', 'server.js')
    const d = deps()
    const result = await applyAntigravitySetup(plan('de', { command: node, args: [cached] }), d)
    expect(d.exec).not.toHaveBeenCalled()
    expect(result.server.state).toBe('failed')
    expect(result.server.detail).toContain('npm install -g polyglots')
  })
})

describe('applyAntigravitySetup: the rules', () => {
  it('creates the file and its folder when there is none', async () => {
    const result = await applyAntigravitySetup(plan(), deps())
    expect(result.rules.state).toBe('done')
    expect(settings()).toEqual({ permissions: { allow: [...ANTIGRAVITY_RULES] } })
    expect(result.rules.backup).toBeUndefined()
    expect(backups()).toEqual([])
  })

  it('adds only the uncovered rules and leaves every other key as it was', async () => {
    agySettings({
      model: 'Gemini 3.8 Flash (Medium)',
      toolPermission: 'request-review',
      permissions: { allow: ['mcp(other/thing)', 'mcp(polyglots/tm_lookup)'], deny: ['command(*)'], ask: ['write_file(*)'] },
      ui: { theme: 'dark' },
    })
    const result = await applyAntigravitySetup(plan(), deps())
    expect(result.rules.state).toBe('done')
    expect(settings()).toEqual({
      model: 'Gemini 3.8 Flash (Medium)',
      toolPermission: 'request-review',
      permissions: {
        allow: ['mcp(other/thing)', 'mcp(polyglots/tm_lookup)', 'mcp(polyglots/glossary_lookup)', 'mcp(polyglots/consistency_lookup)'],
        deny: ['command(*)'],
        ask: ['write_file(*)'],
      },
      ui: { theme: 'dark' },
    })
  })

  it('keeps a timestamped copy of the file it changed', async () => {
    const before = JSON.stringify({ model: 'x' }, null, 2)
    agySettings(before)
    const result = await applyAntigravitySetup(plan(), deps())
    expect(backups()).toEqual(['settings.json.polyglots-bak-2026-12-23T10-15-30-123Z'])
    expect(result.rules.backup).toBe(join(dir(), 'settings.json.polyglots-bak-2026-12-23T10-15-30-123Z'))
    expect(readFileSync(result.rules.backup!, 'utf8')).toBe(before)
  })

  it('refuses a file that is not JSON, and leaves it alone', async () => {
    agySettings('{ "model": "x", // a comment\n }')
    const result = await applyAntigravitySetup(plan(), deps())
    expect(result.rules.state).toBe('failed')
    expect(result.rules.detail).toMatch(/not valid JSON/)
    expect(readFileSync(settingsFile(), 'utf8')).toBe('{ "model": "x", // a comment\n }')
    expect(backups()).toEqual([])
  })

  it.each([
    ['a list at the top', []],
    ['permissions that are not an object', { permissions: ['mcp(polyglots/tm_lookup)'] }],
    ['allow that is not a list', { permissions: { allow: 'mcp(polyglots/tm_lookup)' } }],
  ])('refuses %s', async (_name, content) => {
    agySettings(content)
    const before = readFileSync(settingsFile(), 'utf8')
    const result = await applyAntigravitySetup(plan(), deps())
    expect(result.rules.state).toBe('failed')
    expect(readFileSync(settingsFile(), 'utf8')).toBe(before)
  })

  it('writes nothing when a pattern already covers all three', async () => {
    agySettings({ permissions: { allow: ['mcp(polyglots/(glossary|consistency|tm)_lookup)'] } })
    const p = plan()
    const result = await applyAntigravitySetup(p, deps())
    expect(result.rules.state).toBe('skipped')
    expect(backups()).toEqual([])
  })

  // The plan was read when it was shown; the person may have edited the file
  // in the meantime. What is written is decided from the file as it is now.
  it('reads the file again rather than trusting the plan', async () => {
    const p = plan()
    agySettings({ permissions: { allow: ['mcp(polyglots/glossary_lookup)'] }, added: 'since' })
    await applyAntigravitySetup(p, deps())
    expect(settings()).toEqual({
      permissions: { allow: ['mcp(polyglots/glossary_lookup)', 'mcp(polyglots/consistency_lookup)', 'mcp(polyglots/tm_lookup)'] },
      added: 'since',
    })
  })

  it('leaves no temporary file behind', async () => {
    agySettings({})
    await applyAntigravitySetup(plan(), deps())
    expect(readdirSync(dir()).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })
})
