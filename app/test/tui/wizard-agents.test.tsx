import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { DEFAULT_CONFIG, saveConfig } from '../../src/config.js'
import type { AgentStatus } from '../../src/agent/discover.js'
import { CommandsProvider, type TuiCommands } from '../../src/tui/commands.js'
import { App } from '../../src/tui/App.js'
import { Wizard } from '../../src/tui/screens/Wizard.js'
import { setupStatus } from '../../src/tui/setup.js'
import { DEFAULT_TUI_STATE } from '../../src/tui/state.js'
import { agentStatus, cleanup, ESC_DELAY, fakeCommands, flat, keys, makeHome, memoryTuiState, render, tick, unusableAgent, waitForText, type Home } from './helpers.js'

// The reviewer step when no agent is usable: what was found, which account
// the person has, and the install and sign-in steps for that account on this
// platform, with r to look again.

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

function mount(agents: AgentStatus[], opts: { platform?: NodeJS.Platform; checking?: boolean; commands?: TuiCommands } = {}) {
  const onRecheck = vi.fn()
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
  const commands = opts.commands ?? fakeCommands({ discoverModels: async () => [] })
  const view = render(
    <CommandsProvider value={commands}>
      <Wizard
        start="provider"
        status={status}
        agents={agents}
        onRecord={() => undefined}
        onRecheck={onRecheck}
        onQuit={onQuit}
        onDone={() => undefined}
        {...(opts.platform === undefined ? {} : { platform: opts.platform })}
        {...(opts.checking === undefined ? {} : { checking: opts.checking })}
      />
    </CommandsProvider>,
  )
  return { ...view, onRecheck, onQuit }
}

describe('the reviewer step with no agent ready', () => {
  it('lists what discovery found for each agent and asks which account the person has', async () => {
    const { lastFrame } = mount(nothing())
    await waitForText(lastFrame, 'Which account do you have?')
    const frame = flat(lastFrame())
    expect(frame).toContain('claude not on PATH')
    expect(frame).toContain('agy not on PATH')
    expect(frame).toContain('codex not on PATH')
    expect(frame).toContain('1 Claude')
    expect(frame).toContain('2 Google')
    expect(frame).toContain('3 ChatGPT')
  })

  // "No AI" was the only row in the list, first on the screen, and read as the
  // only way on. The guides are on polyglots' own site, one per agent, and the
  // help comes before the list.
  it('links a guide for each agent, above the list that offers only No AI', async () => {
    const { lastFrame } = mount(nothing())
    await waitForText(lastFrame, 'Or go on without AI')
    const frame = flat(lastFrame())
    for (const page of ['claude', 'antigravity', 'codex']) expect(frame).toContain(`https://ada.tools/polyglots/docs/${page}/`)
    expect(frame.indexOf('Which account do you have?')).toBeLessThan(frame.indexOf('Or go on without AI'))
  })

  it("keeps only the chosen account's guide once one is chosen", async () => {
    const { lastFrame, stdin } = mount(nothing(), { platform: 'win32' })
    await waitForText(lastFrame, 'Which account do you have?')
    stdin.write('1')
    await waitForText(lastFrame, 'claude auth login')
    const frame = flat(lastFrame())
    expect(frame).toContain('https://ada.tools/polyglots/docs/claude/')
    expect(frame).not.toContain('https://ada.tools/polyglots/docs/codex/')
  })

  it("shows the chosen account's install and sign-in steps for Windows", async () => {
    const { lastFrame, stdin } = mount(nothing(), { platform: 'win32' })
    await waitForText(lastFrame, 'Which account do you have?')
    stdin.write('2')
    await waitForText(lastFrame, 'agy login')
    const frame = flat(lastFrame())
    expect(frame).toContain('irm https://antigravity.google/cli/install.ps1 | iex')
    expect(frame).toContain('PowerShell')
    expect(frame).toContain('desktop apps do not include it')
    expect(frame).toContain('https://antigravity.google/docs/getting-started')
    expect(frame).toContain('Press r here to check again')
  })

  it('shows the macOS command on macOS, and switches with another number', async () => {
    const { lastFrame, stdin } = mount(nothing(), { platform: 'darwin' })
    await waitForText(lastFrame, 'Which account do you have?')
    stdin.write('1')
    await waitForText(lastFrame, 'curl -fsSL https://claude.ai/install.sh | bash')
    stdin.write('3')
    await waitForText(lastFrame, 'codex login')
    expect(flat(lastFrame())).not.toContain('claude.ai/install.sh')
  })

  // A found CLI is not told to install again: only what is left.
  it('leaves out the install for an agent that is found but signed out', async () => {
    const agents = [
      agentStatus('claude', { usable: false, auth: { state: 'signed-out' }, reason: 'claude not logged in' }),
      unusableAgent('antigravity', 'agy not on PATH'),
      unusableAgent('codex', 'codex not on PATH'),
    ]
    const { lastFrame, stdin } = mount(agents, { platform: 'darwin' })
    await waitForText(lastFrame, 'Which account do you have?')
    stdin.write('1')
    await waitForText(lastFrame, 'claude auth login')
    expect(flat(lastFrame())).not.toContain('claude.ai/install.sh')
  })

  it('rechecks on r, and says so while discovery runs', async () => {
    const { lastFrame, stdin, onRecheck } = mount(nothing())
    await waitForText(lastFrame, 'Which account do you have?')
    stdin.write('r')
    await tick()
    expect(onRecheck).toHaveBeenCalledTimes(1)
    const checking = mount(nothing(), { checking: true })
    await waitForText(checking.lastFrame, 'Checking again')
  })

  // The steps end by telling the person to quit and start again, and the only
  // key that quit was ctrl+c, which nobody new to a terminal knows and the
  // screen did not say.
  it('quits on q, and names the key where it says to quit', async () => {
    const { lastFrame, stdin, onQuit } = mount(nothing(), { platform: 'win32' })
    await waitForText(lastFrame, 'q quit')
    stdin.write('1')
    await waitForText(lastFrame, 'press q to quit polyglots')
    expect(onQuit).not.toHaveBeenCalled()
    stdin.write('q')
    await tick()
    expect(onQuit).toHaveBeenCalledTimes(1)
  })

  // The No AI row is still there, and enter still picks it: the account
  // question takes digits, not the arrows or enter.
  it('keeps No AI choosable with enter', async () => {
    const saved: unknown[] = []
    const commands = fakeCommands({
      discoverModels: async () => [],
      saveConfig: (patch) => {
        saved.push(patch)
        return { ...patch } as never
      },
    })
    const { lastFrame, stdin } = mount(nothing(), { commands })
    await waitForText(lastFrame, 'Which account do you have?')
    stdin.write('\r')
    await tick()
    expect(saved).toContainEqual({ reviewProvider: 'none' })
  })

  it('does not ask while an agent is ready', async () => {
    const { lastFrame } = mount([agentStatus('claude'), unusableAgent('codex', 'codex not on PATH')])
    await waitForText(lastFrame, 'Claude Code')
    expect(flat(lastFrame())).not.toContain('Which account do you have?')
  })
})

// codex's Windows installer is 90 characters, and Ink breaks a long Text with
// a real newline, so on a narrow screen the copied line ran half a command.
describe('an install command wider than the screen', () => {
  it('keeps it on one line and points at our own page for the whole of it', async () => {
    const { lastFrame, stdin, resize } = mount(nothing(), { platform: 'win32' })
    resize(70, 40)
    await waitForText(lastFrame, 'Which account do you have?')
    stdin.write('3')
    await waitForText(lastFrame, 'codex login')
    const lines = lastFrame().split('\n')
    const at = lines.findIndex((l) => l.includes('powershell -ExecutionPolicy'))
    expect(at).toBeGreaterThanOrEqual(0)
    expect(lines[at + 1]).not.toMatch(/iex|install\.ps1/)
    expect(flat(lastFrame())).toContain('Shortened to fit the screen: copy it whole from https://ada.tools/polyglots/docs/codex/')
  })
})

describe('q on the reviewer step, in the whole app', () => {
  it('leaves polyglots', async () => {
    const onExit = vi.fn()
    const state = memoryTuiState(structuredClone(DEFAULT_TUI_STATE))
    const commands = fakeCommands({ ...state, discoverAgents: async () => nothing(), discoverModels: async () => [] })
    const { lastFrame, stdin } = render(<App commands={commands} onExit={onExit} />)
    await waitForText(lastFrame, 'Setup')
    if (flat(lastFrame()).includes('Step 1 of 6')) {
      stdin.write(keys.esc)
      await tick(ESC_DELAY)
    }
    await waitForText(lastFrame, 'q quit')
    stdin.write('q')
    await tick()
    expect(onExit).toHaveBeenCalledTimes(1)
  })
})
