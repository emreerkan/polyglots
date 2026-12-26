import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { DEFAULT_CONFIG, saveConfig } from '../../src/config.js'
import type { ConnectOptions, ConnectResult } from '../../src/agent/connect.js'
import type { AgentStatus } from '../../src/agent/discover.js'
import type { PolyglotsConfig, ReviewProvider } from '../../src/types.js'
import { CommandsProvider, type TuiCommands } from '../../src/tui/commands.js'
import { App } from '../../src/tui/App.js'
import { Agents } from '../../src/tui/screens/Agents.js'
import { Wizard } from '../../src/tui/screens/Wizard.js'
import { setupStatus } from '../../src/tui/setup.js'
import { DEFAULT_TUI_STATE } from '../../src/tui/state.js'
import { agentStatus, cleanup, ESC_DELAY, fakeCommands, flat, keys, makeHome, memoryTuiState, render, tick, unusableAgent, waitForText, type Home } from './helpers.js'

// The wizard's AI step and the same rows on Check AI agents: one list, one
// key, and the app does the rest. connectAgent is faked here; what it does is
// test/agent/connect.test.ts's.

let home: Home
beforeEach(async () => {
  home = await makeHome()
  saveConfig({ defaultLocale: 'tr' })
})
afterEach(async () => {
  cleanup()
  await home.cleanup()
})

const nothing = (): AgentStatus[] => [
  unusableAgent('claude', 'claude not on PATH'),
  unusableAgent('antigravity', 'agy not on PATH'),
  unusableAgent('codex', 'codex not on PATH'),
]
const notConnected = () => agentStatus('antigravity', { usable: false, setup: { state: 'missing' }, reason: 'antigravity is not set up' })

/** connectAgent, held open until the test says how it ended. */
function connecting() {
  const calls: { provider: ReviewProvider; opts: ConnectOptions; end: (result: ConnectResult) => void }[] = []
  const connectAgent = vi.fn((provider: ReviewProvider, opts: ConnectOptions) => new Promise<ConnectResult>((end) => calls.push({ provider, opts, end })))
  return { calls, connectAgent }
}

function mount(agents: AgentStatus[], over: Partial<TuiCommands> = {}, config: Partial<PolyglotsConfig> = {}) {
  const saved: unknown[] = []
  const onConnected = vi.fn()
  const onQuit = vi.fn()
  const status = setupStatus({
    config: { ...DEFAULT_CONFIG, defaultLocale: 'tr' },
    secrets: {},
    state: DEFAULT_TUI_STATE,
    agents,
    localeConfigured: true,
    glossaryCount: 0,
    hasLocaleRules: false,
    memory: 'missing',
  })
  const commands = fakeCommands({
    discoverModels: async () => [],
    loadConfig: () => ({ ...DEFAULT_CONFIG, defaultLocale: 'tr', ...config }),
    saveConfig: (patch) => {
      saved.push(patch)
      return { ...DEFAULT_CONFIG, ...patch }
    },
    ...over,
  })
  const view = render(
    <CommandsProvider value={commands}>
      <Wizard start="provider" status={status} agents={agents} onRecord={() => undefined} onConnected={onConnected} onQuit={onQuit} onDone={() => undefined} />
    </CommandsProvider>,
  )
  return { ...view, text: () => flat(view.lastFrame()), saved, onConnected, onQuit }
}

describe('the AI step', () => {
  it('lists every AI by the account it uses, the ready one first', async () => {
    const v = mount([unusableAgent('claude', 'claude not on PATH'), notConnected(), agentStatus('codex')])
    await waitForText(v.text, 'Which AI should check your translations?')
    const text = v.text()
    expect(text).toMatch(/ChatGPT Ready\..*Google Installed\. Needs a quick setup\..*Claude Not installed\. polyglots can install it\..*No AI/)
  })

  it('shows no path, command, JSON or address', async () => {
    const v = mount([unusableAgent('claude', 'claude not on PATH'), notConnected(), agentStatus('codex')])
    await waitForText(v.text, 'No AI')
    expect(v.text()).not.toMatch(/PATH|\/opt|mcp|curl|\{|https?:|settings\.json|agy/i)
  })

  it('moves straight on for an AI that is ready', async () => {
    const c = connecting()
    const v = mount([agentStatus('claude')], c)
    await waitForText(v.text, 'Ready.')
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Step 3 of 6')
    expect(v.saved).toEqual([{ reviewProvider: 'claude' }])
    expect(c.connectAgent).not.toHaveBeenCalled()
  })

  // Enter is the consent, so what it consents to is on screen before it.
  it('connects an installed antigravity on enter alone, having said so, and moves on', async () => {
    const c = connecting()
    const v = mount([notConnected()], c)
    await waitForText(v.text, 'polyglots will connect to Antigravity. Your other settings stay the same.')
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Setting up Antigravity')
    c.calls[0]!.opts.onUpdate({ stage: 'connect' })
    await waitForText(v.text, '✓ Signed in')
    expect(v.saved).toEqual([])
    c.calls[0]!.end({ state: 'ready' })
    await waitForText(v.text, 'Step 3 of 6')
    expect(v.saved).toEqual([{ reviewProvider: 'antigravity' }])
    expect(v.onConnected).toHaveBeenCalledTimes(1)
  })

  // Earlier versions registered the tools for one locale; choosing it mends that.
  it('connects again when the plan still has something to do for a usable antigravity', async () => {
    const c = connecting()
    const v = mount([agentStatus('antigravity')], {
      ...c,
      antigravityPlan: () => ({
        server: { state: 'pinned-locale', registeredLocale: 'tr', argv: ['agy'] },
        rules: { state: 'ok', missing: [], file: '/h', json: '{}' },
      }),
    })
    await waitForText(v.text, 'Needs a quick setup')
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Setting up Antigravity')
  })

  it('asks before it installs anything, naming who it comes from', async () => {
    const c = connecting()
    const v = mount(nothing(), c)
    await waitForText(v.text, 'polyglots can install it')
    v.stdin.write(keys.down)
    await tick()
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Install Antigravity from Google?')
    expect(v.text()).toContain('Your other settings stay the same')
    expect(c.connectAgent).not.toHaveBeenCalled()
    v.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    await waitForText(v.text, 'Which AI should check')
    expect(v.text()).toContain('Step 2 of 6')
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Install Claude Code from Anthropic?')
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Setting up Claude Code')
    expect(c.calls[0]!.provider).toBe('claude')
  })

  it('says to go on in the browser, and copies the link on c', async () => {
    const c = connecting()
    const copyText = vi.fn(() => true)
    const v = mount([agentStatus('codex', { usable: false, auth: { state: 'signed-out' } })], { ...c, copyText })
    await waitForText(v.text, 'You need to sign in')
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Setting up Codex')
    c.calls[0]!.opts.onUpdate({ stage: 'sign-in' })
    await waitForText(v.text, 'continue in your browser')
    expect(v.text()).not.toContain('Connect to polyglots')
    c.calls[0]!.opts.onUpdate({ stage: 'sign-in', url: 'https://auth.openai.com/x' })
    await waitForText(v.text, 'c copy the sign-in link')
    v.stdin.write('c')
    await waitForText(v.text, 'Link copied')
    expect(copyText).toHaveBeenCalledWith('https://auth.openai.com/x')
  })

  it('stops on esc and goes back to the list, not past the step', async () => {
    const c = connecting()
    const v = mount([notConnected()], c)
    await waitForText(v.text, 'Needs a quick setup')
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Setting up Antigravity')
    v.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(c.calls[0]!.opts.signal.aborted).toBe(true)
    await waitForText(v.text, 'Which AI should check')
    // A late answer to a cancelled setup changes nothing.
    c.calls[0]!.end({ state: 'ready' })
    await tick()
    expect(v.text()).toContain('Step 2 of 6')
    expect(v.saved).toEqual([])
  })

  it('on a failure offers to try again, the guide, or another AI', async () => {
    const c = connecting()
    const openInBrowser = vi.fn(async () => false)
    const v = mount([notConnected()], { ...c, openInBrowser })
    await waitForText(v.text, 'Needs a quick setup')
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Setting up Antigravity')
    c.calls[0]!.end({ state: 'failed', stage: 'connect', detail: 'agy mcp add exited 1' })
    await waitForText(v.text, 'polyglots could not finish the setup.')
    expect(v.text()).toMatch(/Try again.*Open the guide in your browser.*Choose another AI/)
    // The command's own words are doctor's to show.
    expect(v.text()).not.toContain('agy mcp add')
    expect(v.text()).toContain('polyglots doctor')
    v.stdin.write(keys.down)
    await tick()
    v.stdin.write(keys.enter)
    // No browser to open: the address, to type.
    await waitForText(v.text, 'https://ada.tools/polyglots/docs/antigravity/')
    v.stdin.write(keys.up)
    await tick()
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Setting up Antigravity')
    expect(c.calls).toHaveLength(2)
  })

  it('offers to quit when an installed agent is only found from a new terminal', async () => {
    const c = connecting()
    const v = mount(nothing(), c)
    await waitForText(v.text, 'polyglots can install it')
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Install Claude Code')
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Setting up Claude Code')
    c.calls[0]!.end({ state: 'failed', stage: 'install', notFound: true })
    await waitForText(v.text, 'start polyglots again in a new terminal window')
    for (let i = 0; i < 3; i++) {
      v.stdin.write(keys.down)
      await tick()
    }
    v.stdin.write(keys.enter)
    await tick()
    expect(v.onQuit).toHaveBeenCalledTimes(1)
  })

  // Enter on a second walk through setup used to land on the first row and
  // change the reviewer without a word.
  it('starts on the AI already chosen when it is ready', async () => {
    const v = mount([agentStatus('claude'), agentStatus('antigravity')], {}, { reviewProvider: 'antigravity' })
    await waitForText(v.text, 'No AI')
    v.stdin.write(keys.enter)
    await waitForText(v.text, 'Step 3 of 6')
    expect(v.saved).toEqual([{ reviewProvider: 'antigravity' }])
  })
})

describe('the same rows on Check AI agents', () => {
  it('sets up the chosen agent on enter and stays on the screen', async () => {
    const c = connecting()
    const onConnected = vi.fn()
    const onBack = vi.fn()
    const commands = fakeCommands(c)
    const view = render(
      <CommandsProvider value={commands}>
        <Agents agents={[agentStatus('claude'), notConnected()]} checking={false} onRecheck={vi.fn()} onConnected={onConnected} onBack={onBack} />
      </CommandsProvider>,
    )
    const text = () => flat(view.lastFrame())
    await waitForText(text, 'Needs a quick setup')
    // Ready already: nothing to do.
    view.stdin.write(keys.enter)
    await tick()
    expect(c.connectAgent).not.toHaveBeenCalled()
    view.stdin.write(keys.down)
    await tick()
    view.stdin.write(keys.enter)
    await waitForText(text, 'Setting up Antigravity')
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(onBack).not.toHaveBeenCalled()
    await waitForText(text, 'Needs a quick setup')
    view.stdin.write(keys.enter)
    await waitForText(text, 'Setting up Antigravity')
    c.calls[1]!.end({ state: 'ready' })
    await waitForText(text, 'r re-check')
    expect(onConnected).toHaveBeenCalledTimes(1)
  })
})

// The header kept the reviewer from launch until the next start.
describe('the header after the AI step', () => {
  it('names the AI just chosen', async () => {
    let config: PolyglotsConfig = { ...DEFAULT_CONFIG, defaultLocale: 'tr' }
    const commands = fakeCommands({
      ...memoryTuiState(structuredClone(DEFAULT_TUI_STATE)),
      loadConfig: () => config,
      saveConfig: (patch) => (config = { ...config, ...patch }),
      discoverAgents: async () => [unusableAgent('claude', 'claude not on PATH'), agentStatus('codex')],
      discoverModels: async () => [],
    })
    const { lastFrame, stdin } = render(<App commands={commands} />)
    const text = () => flat(lastFrame())
    await waitForText(text, 'Step 1 of 6')
    stdin.write(keys.esc)
    await tick(ESC_DELAY)
    await waitForText(text, 'ChatGPT Ready')
    stdin.write(keys.enter)
    await waitForText(text, 'Step 3 of 6')
    expect(text().slice(0, text().indexOf('Step 3 of 6'))).toMatch(/codex/i)
  })
})

// The provider check at launch may have found agy signed out, and its answer
// wins over discovery's for five minutes: a person who had just signed in was
// still told to.
describe('after a sign-in, in the whole app', () => {
  it('forgets what the launch check said about the sign-in', async () => {
    let signedIn = false
    const state = memoryTuiState()
    const commands = fakeCommands({
      ...state,
      loadConfig: () => ({ ...DEFAULT_CONFIG, defaultLocale: 'tr', reviewProvider: 'antigravity' }),
      discoverAgents: async () => [agentStatus('antigravity')],
      checkProvider: async () => ({ provider: 'antigravity', signIn: { state: signedIn ? 'signed-in' : 'signed-out', ms: 1 }, at: Date.now() }),
      connectAgent: async () => {
        signedIn = true
        return { state: 'ready' }
      },
    })
    const { lastFrame, stdin } = render(<App commands={commands} />)
    const text = () => flat(lastFrame())
    const { openFromHome } = await import('./helpers.js')
    await tick()
    await openFromHome(stdin, 'agents')
    await waitForText(text, 'You need to sign in')
    stdin.write(keys.enter)
    await waitForText(text, 'Google Ready')
  })
})
