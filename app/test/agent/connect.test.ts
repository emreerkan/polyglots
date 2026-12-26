import { describe, expect, it, vi } from 'vitest'
import { connectAgent, runSetupCommand, signInUrl, type ConnectDeps, type ConnectUpdate, type SetupCommand } from '../../src/agent/connect.js'
import type { AntigravityPlan } from '../../src/agent/antigravity-setup.js'
import type { AgentStatus } from '../../src/agent/discover.js'
import type { ReviewProvider } from '../../src/types.js'
import { agentStatus, unusableAgent } from '../tui/helpers.js'

// Everything the app does for an agent, with the machine faked: what is
// installed, signed in and set up is state here, and each command changes it.

const signedOut = (p: ReviewProvider) => agentStatus(p, { usable: false, auth: { state: 'signed-out' }, reason: `${p} not signed in` })
const notConnected = () => agentStatus('antigravity', { usable: false, setup: { state: 'missing' }, reason: 'antigravity is not set up' })
const plan = (state: 'ok' | 'missing' | 'pinned-locale'): AntigravityPlan => ({
  server: { state, argv: ['agy', 'mcp', 'add', 'polyglots', '/opt/node', '/opt/server.js'] },
  rules: { state: 'ok', missing: [], file: '/h/settings.json', json: '{}' },
})

function machine(first: AgentStatus, over: Partial<ConnectDeps> = {}) {
  const now = { agent: first, plan: plan('ok') }
  const ran: SetupCommand[] = []
  const updates: ConnectUpdate[] = []
  const deps: ConnectDeps = {
    platform: 'darwin',
    env: { PATH: '/usr/bin' },
    discover: vi.fn(async () => [now.agent]),
    run: vi.fn(async (command: SetupCommand) => {
      ran.push(command)
      return { code: 0, output: '', timedOut: false }
    }),
    plan: () => now.plan,
    apply: vi.fn(async () => {
      now.plan = plan('ok')
      now.agent = agentStatus('antigravity')
      return { server: { state: 'done' as const }, rules: { state: 'skipped' as const, file: '/h/settings.json' } }
    }),
    ...over,
  }
  const signal = new AbortController()
  const go = () => connectAgent(first.provider, { signal: signal.signal, onUpdate: (u) => updates.push(u) }, deps)
  return { now, ran, updates, deps, signal, go }
}

describe('connectAgent', () => {
  it('runs nothing for an agent that is ready', async () => {
    const m = machine(agentStatus('claude'))
    expect(await m.go()).toEqual({ state: 'ready' })
    expect(m.ran).toEqual([])
  })

  it('installs, signs in and connects, in that order, for an antigravity that is not there', async () => {
    const m = machine(unusableAgent('antigravity', 'agy not on PATH'))
    m.deps.run = async (command) => {
      m.ran.push(command)
      m.now.agent = m.ran.length === 1 ? signedOut('antigravity') : notConnected()
      m.now.plan = plan('missing')
      return { code: 0, output: '', timedOut: false }
    }
    expect(await m.go()).toEqual({ state: 'ready' })
    expect(m.ran.map((c) => [c.file, ...c.args])).toEqual([
      ['curl -fsSL https://antigravity.google/cli/install.sh | bash'],
      ['/opt/bin/agy', 'login'],
    ])
    expect(m.deps.apply).toHaveBeenCalledTimes(1)
    expect(m.updates.map((u) => u.stage)).toEqual(['install', 'sign-in', 'connect'])
  })

  // codex's installer reads answers from the terminal itself, past our stdin,
  // which is the app's screen.
  it("tells codex's installer to ask nothing", async () => {
    const m = machine(unusableAgent('codex', 'codex not on PATH'))
    await m.go()
    expect(m.ran[0]!.env.CODEX_NON_INTERACTIVE).toBe('1')
  })

  it('registers the tools again for a usable antigravity whose registration names a locale', async () => {
    const m = machine(agentStatus('antigravity'))
    m.now.plan = plan('pinned-locale')
    expect(await m.go()).toEqual({ state: 'ready' })
    expect(m.deps.apply).toHaveBeenCalledTimes(1)
    expect(m.ran).toEqual([])
  })

  // The token file outlives a sign-out, so agy itself is asked.
  it('asks antigravity itself whether it is signed in', async () => {
    const m = machine(agentStatus('antigravity'))
    await m.go()
    expect(m.deps.discover).toHaveBeenCalledWith({ refresh: true, account: true })
  })

  it('says the install failed, with the last line the installer printed', async () => {
    const m = machine(unusableAgent('claude', 'claude not on PATH'), {
      run: async () => ({ code: 1, output: 'Downloading\ncurl: (6) Could not resolve host\n', timedOut: false }),
    })
    expect(await m.go()).toEqual({ state: 'failed', stage: 'install', detail: 'curl: (6) Could not resolve host' })
  })

  it('says so when the installer finished and the agent is still not found', async () => {
    const m = machine(unusableAgent('claude', 'claude not on PATH'))
    expect(await m.go()).toEqual({ state: 'failed', stage: 'install', notFound: true })
  })

  // An install cannot put a file at a path the person set themselves.
  it('installs nothing when the path of the agent was set by hand', async () => {
    const m = machine({ ...unusableAgent('claude', 'POLYGLOTS_CLAUDE_BIN=/x does not exist'), binSource: 'POLYGLOTS_AGENT_BIN' })
    expect(await m.go()).toEqual({ state: 'failed', stage: 'install', detail: 'POLYGLOTS_CLAUDE_BIN=/x does not exist' })
    expect(m.ran).toEqual([])
  })

  it('says the sign-in failed when the agent is still signed out', async () => {
    const m = machine(signedOut('codex'))
    expect(await m.go()).toMatchObject({ state: 'failed', stage: 'sign-in' })
  })

  it('says the connection failed when antigravity is still not set up', async () => {
    const m = machine(notConnected(), {
      apply: async () => ({ server: { state: 'failed', detail: 'agy mcp add exited 1' }, rules: { state: 'skipped', file: '/h' } }),
    })
    m.now.plan = plan('missing')
    expect(await m.go()).toEqual({ state: 'failed', stage: 'connect', detail: 'agy mcp add exited 1' })
  })

  it('passes on the sign-in link, and changes nothing after a cancel', async () => {
    const m = machine(signedOut('antigravity'))
    m.now.plan = plan('missing')
    m.deps.run = async (_command, { onOutput }) => {
      onOutput('visit:\n\n  https://accounts.google.com/o/oauth2/auth?a=1&b=2\n\nWaiting')
      m.signal.abort()
      return { code: null, output: '', timedOut: false }
    }
    expect(await m.go()).toEqual({ state: 'cancelled' })
    expect(m.updates).toContainEqual({ stage: 'sign-in', url: 'https://accounts.google.com/o/oauth2/auth?a=1&b=2' })
    expect(m.deps.apply).not.toHaveBeenCalled()
  })
})

describe('signInUrl', () => {
  it('reads the link only once it is whole, and not the local server address', () => {
    expect(signInUrl('Starting local login server on http://localhost:1455.\nhttps://auth.openai.com/oauth/auth')).toBeUndefined()
    expect(signInUrl('server on http://localhost:1455.\nhttps://auth.openai.com/oauth/authorize?x=1\n')).toBe('https://auth.openai.com/oauth/authorize?x=1')
  })
})

describe.skipIf(process.platform === 'win32')('runSetupCommand', () => {
  const sh = (line: string): SetupCommand => ({ file: line, args: [], shell: true, env: process.env })
  const quiet = { onOutput: () => undefined, timeoutMs: 10_000 }

  it('collects what the command printed on both streams, and its exit code', async () => {
    const result = await runSetupCommand(sh('echo one; echo two >&2; exit 3'), { ...quiet, signal: new AbortController().signal })
    expect(result.code).toBe(3)
    expect(result.output).toContain('one')
    expect(result.output).toContain('two')
  })

  // The app owns the terminal: an installer that opens /dev/tty must not get it.
  it('gives the command no terminal', async () => {
    const result = await runSetupCommand(sh('if ( : </dev/tty ) 2>/dev/null; then echo tty; else echo none; fi'), {
      ...quiet,
      signal: new AbortController().signal,
    })
    expect(result.output.trim()).toBe('none')
  })

  it('ends the whole command on a cancel, not only the shell', async () => {
    const abort = new AbortController()
    let pid = 0
    const result = await runSetupCommand(sh('sleep 30 & echo $!; wait'), {
      ...quiet,
      signal: abort.signal,
      onOutput: (text) => {
        pid = Number(text.trim())
        abort.abort()
      },
    })
    expect(result.code).toBeNull()
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow())
  })
})
