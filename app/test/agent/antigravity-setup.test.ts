import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { antigravityFixSteps, antigravityPlan, commandLine, pinnedLocaleWarning } from '../../src/agent/antigravity-setup.js'
import { ANTIGRAVITY_RULES } from '../../src/agent/providers.js'

// Every case builds its own home under the system temp folder. The real
// ~/.gemini is shared with the person's own Gemini tools and is never read.

let root: string
let home: string
let node: string
let server: string

const settingsFile = () => join(home, '.gemini', 'antigravity-cli', 'settings.json')

function agySettings(content: unknown): void {
  mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true })
  writeFileSync(settingsFile(), typeof content === 'string' ? content : JSON.stringify(content))
}

function agyMcp(content: unknown): void {
  mkdirSync(join(home, '.gemini', 'config'), { recursive: true })
  writeFileSync(join(home, '.gemini', 'config', 'mcp_config.json'), typeof content === 'string' ? content : JSON.stringify(content))
}

const registered = (env: Record<string, string> = {}) => ({
  mcpServers: { polyglots: { command: node, args: [server], env } },
})

const plan = (over: Partial<Parameters<typeof antigravityPlan>[0]> = {}) =>
  antigravityPlan({ home, launch: { command: node, args: [server] }, platform: 'linux', ...over })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'polyglots-agy-plan-'))
  home = join(root, 'home')
  mkdirSync(home)
  node = join(root, 'node')
  server = join(root, 'dist', 'mcp', 'server.js')
  writeFileSync(node, '')
  mkdirSync(join(root, 'dist', 'mcp'), { recursive: true })
  writeFileSync(server, '')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('antigravityPlan: the server', () => {
  it('builds the agy command from the launch, options before the name', () => {
    expect(plan().server.argv).toEqual(['agy', 'mcp', 'add', 'polyglots', node, server])
  })

  it('is missing when nothing is registered, including a home with no Gemini folder at all', () => {
    expect(plan().server.state).toBe('missing')
    agyMcp({ mcpServers: {} })
    expect(plan().server.state).toBe('missing')
  })

  // What agy itself leaves on a fresh machine: its first start writes an empty
  // mcp_config.json. Reading that as unknown hid the register step from the
  // very person who needed it, and called antigravity usable.
  it('is missing when agy left an empty registration file, or one with no servers in it', () => {
    agyMcp('')
    expect(plan().server.state).toBe('missing')
    expect(antigravityFixSteps(plan()).map((s) => s.title)).toContain('Register the polyglots tools with agy:')
    agyMcp('  \n')
    expect(plan().server.state).toBe('missing')
    agyMcp({})
    expect(plan().server.state).toBe('missing')
  })

  it('is missing when the registered server file no longer exists', () => {
    agyMcp({ mcpServers: { polyglots: { command: node, args: [join(root, 'gone.js')], env: { POLYGLOTS_LOCALE: 'de' } } } })
    const p = plan()
    expect(p.server.state).toBe('missing')
    expect(p.server.detail).toContain(join(root, 'gone.js'))
  })

  it('is unknown, not missing, when the registration cannot be read', () => {
    agyMcp('{ not json')
    expect(plan().server.state).toBe('unknown')
  })

  it('is ok when registered without a locale, which each run then gives', () => {
    agyMcp(registered())
    expect(plan().server.state).toBe('ok')
  })

  // A value in the registration wins over the one agy hands down from the
  // run, so any locale there, this one included, answers for every other run.
  it.each(['tr', 'de'])('is pinned-locale when the registration names %s, and names it', (registeredFor) => {
    agyMcp(registered({ POLYGLOTS_LOCALE: registeredFor }))
    const p = plan()
    expect(p.server.state).toBe('pinned-locale')
    expect(p.server.registeredLocale).toBe(registeredFor)
    expect(p.server.argv.join(' ')).not.toContain('POLYGLOTS_LOCALE')
  })
})

describe('pinnedLocaleWarning', () => {
  it('names both locales when the registration is for another one', () => {
    agyMcp(registered({ POLYGLOTS_LOCALE: 'tr' }))
    const warning = pinnedLocaleWarning(home, 'de')
    expect(warning).toContain('in tr, not de')
    expect(warning).toContain('polyglots setup --locale de --provider antigravity')
  })

  it('is quiet for the same locale spelled either way, for none, and for no file', () => {
    expect(pinnedLocaleWarning(home, 'de')).toBeUndefined()
    agyMcp(registered({ POLYGLOTS_LOCALE: 'pt_BR' }))
    expect(pinnedLocaleWarning(home, 'pt-br')).toBeUndefined()
    agyMcp(registered())
    expect(pinnedLocaleWarning(home, 'de')).toBeUndefined()
  })
})

describe('antigravityPlan: the Node path', () => {
  it('warns when Node runs from an fnm per-shell folder it cannot resolve away', () => {
    const shell = join(root, 'fnm_multishells', '123_456', 'bin', 'node')
    const p = plan({ launch: { command: shell, args: [server] }, realpath: (x) => x })
    expect(p.server.launchWarning).toMatch(/only while/)
    expect(p.server.argv[4]).toBe(shell)
  })

  it('registers the resolved installation instead when the per-shell path is a link to it', () => {
    const install = join(root, 'node-versions', 'v24.1.0', 'installation')
    mkdirSync(join(install, 'bin'), { recursive: true })
    writeFileSync(join(install, 'bin', 'node'), '')
    mkdirSync(join(root, 'fnm_multishells'))
    symlinkSync(install, join(root, 'fnm_multishells', '123_456'))
    const p = plan({ launch: { command: join(root, 'fnm_multishells', '123_456', 'bin', 'node'), args: [server] } })
    expect(p.server.argv[4]).toMatch(/node-versions[\\/]v24\.1\.0[\\/]installation[\\/]bin[\\/]node$/)
    expect(p.server.launchWarning).toBeUndefined()
  })

  it('says nothing about an ordinary Node path', () => {
    expect(plan().server.launchWarning).toBeUndefined()
  })

  // npx runs a package from a cache folder named for a hash of the request.
  // Registered, that path works until npm cleans its cache or a newer
  // version gets a new hash, and then agy silently starts no tools.
  it.each([
    ['macOS and Linux', ['', 'Users', 'x', '.npm', '_npx', '0a1b2c', 'node_modules', 'polyglots', 'dist', 'mcp', 'server.js'].join('/')],
    ['Windows', 'C:\\Users\\x\\AppData\\Local\\npm-cache\\_npx\\0a1b2c\\node_modules\\polyglots\\dist\\mcp\\server.js'],
  ])('warns when polyglots runs from the npx cache, on %s', (_name, cached) => {
    const p = plan({ launch: { command: node, args: [cached] } })
    expect(p.server.launchWarning).toContain('npm install -g polyglots')
    const steps = antigravityFixSteps(p)
    expect(steps.map((s) => s.title).join('\n')).toContain('npm install -g polyglots')
  })

  it('says both when Node is per-shell and polyglots is from the npx cache', () => {
    const shell = join(root, 'fnm_multishells', '123_456', 'bin', 'node')
    const cached = join(root, '_npx', 'abc', 'node_modules', 'polyglots', 'dist', 'mcp', 'server.js')
    const p = plan({ launch: { command: shell, args: [cached] }, realpath: (x) => x })
    expect(p.server.launchWarning).toMatch(/only while/)
    expect(p.server.launchWarning).toContain('npm install -g polyglots')
  })
})

describe('antigravityPlan: the rules', () => {
  it('names the settings file, and asks for all three rules when it does not exist', () => {
    const p = plan()
    expect(p.rules.file).toBe(settingsFile())
    expect(p.rules.state).toBe('missing')
    expect(p.rules.missing).toEqual(ANTIGRAVITY_RULES)
  })

  it('shows only the rules still missing, as JSON to merge', () => {
    agySettings({ permissions: { allow: ['mcp(polyglots/glossary_lookup)'], deny: ['command(*)'] } })
    const p = plan()
    expect(p.rules.missing).toEqual(['mcp(polyglots/consistency_lookup)', 'mcp(polyglots/tm_lookup)'])
    expect(JSON.parse(p.rules.json)).toEqual({ permissions: { allow: ['mcp(polyglots/consistency_lookup)', 'mcp(polyglots/tm_lookup)'] } })
  })

  it('is ok when an equivalent pattern covers them', () => {
    agySettings({ permissions: { allow: ['mcp(polyglots/(glossary|consistency|tm)_lookup)'] } })
    const p = plan()
    expect(p.rules.state).toBe('ok')
    expect(p.rules.missing).toEqual([])
  })

  it('is unknown for a file that cannot be parsed', () => {
    agySettings('{ not json')
    expect(plan().rules.state).toBe('unknown')
  })
})

describe('commandLine', () => {
  // Double quotes are the one quoting bash, PowerShell and cmd all read the
  // same way, and nothing here may need $(...) or another shell's syntax.
  it('quotes paths and anything with a space in double quotes, and leaves plain words', () => {
    expect(commandLine(['agy', 'mcp', 'add', '--env', 'POLYGLOTS_LOCALE=de', 'polyglots', '/usr/bin/node', 'C:\\Program Files\\nodejs\\node.exe'])).toBe(
      'agy mcp add --env POLYGLOTS_LOCALE=de polyglots "/usr/bin/node" "C:\\Program Files\\nodejs\\node.exe"',
    )
  })
})

describe('antigravityFixSteps', () => {
  it('has nothing to say when everything is in place', () => {
    agyMcp(registered())
    agySettings({ permissions: { allow: [...ANTIGRAVITY_RULES] } })
    expect(antigravityFixSteps(plan())).toEqual([])
  })

  it('gives the command and the JSON, filled in', () => {
    const steps = antigravityFixSteps(plan())
    expect(steps).toHaveLength(2)
    expect(steps[0]!.command).toBe(`agy mcp add polyglots "${node}" "${server}"`)
    expect(steps[1]!.file).toBe(settingsFile())
    expect(steps[1]!.json).toContain('mcp(polyglots/tm_lookup)')
    expect(steps.map((s) => s.command ?? '').join(' ')).not.toContain('$(')
  })

  it('says why the tools are registered again when a locale is in the registration', () => {
    agyMcp(registered({ POLYGLOTS_LOCALE: 'tr' }))
    agySettings({ permissions: { allow: [...ANTIGRAVITY_RULES] } })
    const steps = antigravityFixSteps(plan())
    expect(steps).toHaveLength(1)
    expect(steps[0]!.title).toContain('tr')
    expect(steps[0]!.command).toBe(`agy mcp add polyglots "${node}" "${server}"`)
  })

  it('adds the Node warning as a step of its own', () => {
    const shell = join(root, 'fnm_multishells', '1_2', 'bin', 'node')
    const steps = antigravityFixSteps(plan({ launch: { command: shell, args: [server] }, realpath: (x) => x }))
    expect(steps.some((s) => /only while/.test(s.title) && s.command === undefined)).toBe(true)
  })
})
