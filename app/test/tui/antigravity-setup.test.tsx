import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { DEFAULT_CONFIG, saveConfig } from '../../src/config.js'
import type { AntigravityApplyResult, AntigravityPlan } from '../../src/agent/antigravity-setup.js'
import type { AgentStatus } from '../../src/agent/discover.js'
import { CommandsProvider, type TuiCommands } from '../../src/tui/commands.js'
import { Agents } from '../../src/tui/screens/Agents.js'
import { Wizard } from '../../src/tui/screens/Wizard.js'
import { setupStatus } from '../../src/tui/setup.js'
import { DEFAULT_TUI_STATE } from '../../src/tui/state.js'
import { agentStatus, cleanup, ESC_DELAY, fakeCommands, flat, keys, makeHome, render, tick, unusableAgent, waitForText, type Home } from './helpers.js'

// The plan and the apply are faked: the real ones read and write agy's files
// under a home, and run agy. These tests are about what the screens show and
// when they apply.

let home: Home
beforeEach(async () => {
  home = await makeHome()
  saveConfig({ defaultLocale: 'tr' })
})
afterEach(async () => {
  cleanup()
  await home.cleanup()
})

const FILE = '/h/.gemini/antigravity-cli/settings.json'

const planOf = (over: { server?: Partial<AntigravityPlan['server']>; rules?: Partial<AntigravityPlan['rules']> } = {}): AntigravityPlan => ({
  server: { state: 'ok', argv: ['agy', 'mcp', 'add', '--env', 'POLYGLOTS_LOCALE=tr', 'polyglots', '/opt/node', '/opt/server.js'], ...over.server },
  rules: { state: 'ok', missing: [], file: FILE, json: '{}', ...over.rules },
})

const missingBoth = planOf({
  server: { state: 'missing', detail: 'the polyglots MCP server is not registered' },
  rules: {
    state: 'missing',
    missing: ['mcp(polyglots/tm_lookup)'],
    json: JSON.stringify({ permissions: { allow: ['mcp(polyglots/tm_lookup)'] } }, null, 2),
  },
})

const notSetUp = (): AgentStatus =>
  agentStatus('antigravity', { usable: false, reason: 'antigravity is not set up', setup: { state: 'missing', detail: 'not set up' } })

function commandsWith(plan: () => AntigravityPlan, over: Partial<TuiCommands> = {}) {
  const applied: AntigravityApplyResult = { server: { state: 'done' }, rules: { state: 'done', file: FILE } }
  return fakeCommands({
    antigravityPlan: vi.fn(() => plan()),
    applyAntigravitySetup: vi.fn(async () => applied),
    ...over,
  })
}

function mountAgents(agents: AgentStatus[], commands: TuiCommands) {
  const onRecheck = vi.fn()
  const onBack = vi.fn()
  const view = render(
    <CommandsProvider value={commands}>
      <Agents agents={agents} checking={false} onRecheck={onRecheck} onBack={onBack} />
    </CommandsProvider>,
  )
  return { ...view, onRecheck, onBack }
}

describe("antigravity's setup on the agents screen", () => {
  it('shows the three rows, the command and the rules to add', async () => {
    const commands = commandsWith(() => missingBoth)
    const { lastFrame } = mountAgents([agentStatus('claude'), notSetUp()], commands)
    await waitForText(() => flat(lastFrame()), 'Tools allowed')
    const frame = flat(lastFrame())
    expect(frame).toContain('agy found')
    expect(frame).toContain('/opt/bin/agy')
    expect(frame).toContain('Tools registered for tr')
    expect(frame).toContain('agy mcp add --env POLYGLOTS_LOCALE=tr polyglots "/opt/node" "/opt/server.js"')
    expect(frame).toContain(FILE)
    expect(frame).toContain('"mcp(polyglots/tm_lookup)"')
    expect(frame).toContain('a set antigravity up')
    expect(commands.antigravityPlan).toHaveBeenCalledWith('tr')
  })

  it('shows what will change on a, applies on y, and checks again', async () => {
    let plan = missingBoth
    const commands = commandsWith(() => plan)
    const { lastFrame, stdin, onRecheck } = mountAgents([notSetUp()], commands)
    await waitForText(() => flat(lastFrame()), 'a set antigravity up')
    stdin.write('a')
    await waitForText(() => flat(lastFrame()), 'This will')
    const confirm = flat(lastFrame())
    expect(confirm).toContain('agy mcp add')
    expect(confirm).toContain('mcp(polyglots/tm_lookup)')
    expect(confirm).toContain('copy')
    expect(commands.applyAntigravitySetup).not.toHaveBeenCalled()
    plan = planOf()
    stdin.write('y')
    await waitForText(() => flat(lastFrame()), 'Registered the polyglots tools with agy')
    expect(commands.applyAntigravitySetup).toHaveBeenCalledWith(missingBoth)
    expect(onRecheck).toHaveBeenCalled()
    expect(flat(lastFrame())).not.toContain('a set antigravity up')
  })

  it('changes nothing on n or esc, and esc does not leave the screen', async () => {
    const commands = commandsWith(() => missingBoth)
    const { lastFrame, stdin, onBack } = mountAgents([notSetUp()], commands)
    await waitForText(() => flat(lastFrame()), 'a set antigravity up')
    stdin.write('a')
    await waitForText(() => flat(lastFrame()), 'This will')
    stdin.write('n')
    await tick()
    expect(flat(lastFrame())).not.toContain('This will')
    stdin.write('a')
    await waitForText(() => flat(lastFrame()), 'This will')
    stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(flat(lastFrame())).not.toContain('This will')
    expect(onBack).not.toHaveBeenCalled()
    expect(commands.applyAntigravitySetup).not.toHaveBeenCalled()
  })

  it('offers nothing to apply when antigravity is set up', async () => {
    const commands = commandsWith(() => planOf())
    const { lastFrame, stdin } = mountAgents([agentStatus('antigravity')], commands)
    await waitForText(() => flat(lastFrame()), 'Tools allowed')
    expect(flat(lastFrame())).not.toContain('a set antigravity up')
    stdin.write('a')
    await tick()
    expect(flat(lastFrame())).not.toContain('This will')
  })

  it('shows no rows for an agy that is not installed', async () => {
    const commands = commandsWith(() => missingBoth)
    const { lastFrame } = mountAgents([agentStatus('claude'), unusableAgent('antigravity', 'agy not on PATH')], commands)
    await waitForText(() => flat(lastFrame()), 'agy not on PATH')
    expect(flat(lastFrame())).not.toContain('Tools allowed')
    expect(commands.antigravityPlan).not.toHaveBeenCalled()
  })
})

describe("antigravity's setup in the wizard's reviewer step", () => {
  const status = setupStatus({
    config: { ...DEFAULT_CONFIG, defaultLocale: 'tr' },
    secrets: {},
    state: DEFAULT_TUI_STATE,
    agents: [],
    localeConfigured: true,
    glossaryCount: 0,
    hasLocaleRules: false,
    memory: 'missing',
  })

  function mountWizard(agents: AgentStatus[], commands: TuiCommands) {
    const onRecheck = vi.fn()
    const onDone = vi.fn()
    const view = render(
      <CommandsProvider value={commands}>
        <Wizard start="provider" status={status} agents={agents} onRecord={() => undefined} onRecheck={onRecheck} onDone={onDone} />
      </CommandsProvider>,
    )
    return { ...view, onRecheck }
  }

  it('shows the rows for an installed agy that is not set up, and applies them', async () => {
    const commands = commandsWith(() => missingBoth, { discoverModels: vi.fn(async () => []) })
    const { lastFrame, stdin, onRecheck } = mountWizard([unusableAgent('claude', 'not installed'), notSetUp()], commands)
    await waitForText(() => flat(lastFrame()), 'a set antigravity up')
    stdin.write('a')
    await waitForText(() => flat(lastFrame()), 'This will')
    // esc while the question is up cancels it, and does not skip the step.
    stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(flat(lastFrame())).toContain('Review provider')
    stdin.write('a')
    await waitForText(() => flat(lastFrame()), 'This will')
    stdin.write(keys.enter)
    await waitForText(() => flat(lastFrame()), 'Registered the polyglots tools with agy')
    expect(commands.applyAntigravitySetup).toHaveBeenCalledTimes(1)
    expect(onRecheck).toHaveBeenCalled()
    expect(flat(lastFrame())).toContain('Review provider')
  })

  it('shows nothing about antigravity when it is set up', async () => {
    const commands = commandsWith(() => planOf(), { discoverModels: vi.fn(async () => []) })
    const { lastFrame } = mountWizard([agentStatus('claude'), agentStatus('antigravity')], commands)
    await waitForText(() => flat(lastFrame()), 'Claude Code')
    expect(flat(lastFrame())).not.toContain('Tools allowed')
  })
})

// Ink breaks a long Text with real newlines at the box's width. A Windows agy
// command is about 170 characters, wider than the frame ever gets, so the
// copy a person took from the screen had a newline inside "C:\Program
// Files\nodejs\node.exe", and PowerShell ran half a command.
describe("antigravity's command on a narrow screen", () => {
  const windows = planOf({
    server: {
      state: 'missing',
      detail: 'the polyglots MCP server is not registered',
      argv: [
        'agy', 'mcp', 'add', '--env', 'POLYGLOTS_LOCALE=tr', 'polyglots',
        'C:\\Program Files\\nodejs\\node.exe',
        'C:\\Users\\Locale Representative\\AppData\\Roaming\\npm\\node_modules\\polyglots\\dist\\mcp\\server.js',
      ],
    },
  })

  it('keeps the command on one line and says where to copy it whole', async () => {
    const commands = commandsWith(() => windows)
    const { lastFrame } = render(
      <CommandsProvider value={commands}>
        <Agents agents={[notSetUp()]} checking={false} onRecheck={vi.fn()} onBack={vi.fn()} />
      </CommandsProvider>,
      { columns: 100, rows: 40 },
    )
    await waitForText(() => flat(lastFrame()), 'Tools allowed')
    const lines = lastFrame().split('\n')
    const at = lines.findIndex((l) => l.includes('agy mcp add'))
    expect(at).toBeGreaterThanOrEqual(0)
    // Nothing of the command spills onto the next line.
    expect(lines[at + 1]).not.toMatch(/server\.js|node\.exe|Roaming/)
    expect(flat(lastFrame())).toContain('Shortened to fit the screen: polyglots doctor prints it whole, to copy.')
  })

  it('adds no note when the command fits', async () => {
    const commands = commandsWith(() => missingBoth)
    const { lastFrame } = mountAgents([notSetUp()], commands)
    await waitForText(() => flat(lastFrame()), 'Tools allowed')
    expect(flat(lastFrame())).not.toContain('Shortened to fit')
  })
})
