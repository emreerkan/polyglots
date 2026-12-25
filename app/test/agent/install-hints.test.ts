import { describe, expect, it } from 'vitest'
import { ACCOUNTS, hintPlatform, installHint, installSteps, INSTALL_HINTS } from '../../src/agent/install-hints.js'
import { PROVIDERS } from '../../src/agent/providers.js'
import { agentStatus, unusableAgent } from '../tui/helpers.js'

describe('install hints', () => {
  it('has an entry for every provider on every platform, each with a vendor page', () => {
    for (const provider of PROVIDERS) {
      for (const platform of ['darwin', 'win32', 'linux'] as const) {
        const hint = installHint(provider, platform)
        expect(hint.install.command.length).toBeGreaterThan(0)
        expect(hint.page).toMatch(/^https:\/\//)
        expect(hint.signIn.command.length).toBeGreaterThan(0)
        expect(hint.desktopNote.length).toBeGreaterThan(0)
      }
    }
    expect(Object.keys(INSTALL_HINTS).sort()).toEqual([...PROVIDERS].sort())
  })

  // The bash pipe is useless on Windows. A bare irm is useless in Command
  // Prompt, so the Windows line starts PowerShell itself and runs in either.
  it('gives Windows a command for PowerShell and Command Prompt, and the others a shell one', () => {
    expect(installHint('claude', 'win32').install.command).toBe('powershell -ExecutionPolicy ByPass -c "irm https://claude.ai/install.ps1 | iex"')
    expect(installHint('claude', 'darwin').install.command).toBe('curl -fsSL https://claude.ai/install.sh | bash')
    expect(installHint('antigravity', 'win32').install.command).toBe('powershell -ExecutionPolicy ByPass -c "irm https://antigravity.google/cli/install.ps1 | iex"')
    expect(installHint('antigravity', 'linux').install.command).toBe('curl -fsSL https://antigravity.google/cli/install.sh | bash')
    expect(installHint('codex', 'win32').install.command).toContain('irm https://chatgpt.com/codex/install.ps1 | iex')
    expect(installHint('codex', 'darwin').install.command).toBe('curl -fsSL https://chatgpt.com/codex/install.sh | sh')
    for (const p of PROVIDERS) expect(installHint(p, 'win32').install.command).not.toContain('| bash')
  })

  it('reads any other platform as linux', () => {
    expect(hintPlatform('freebsd')).toBe('linux')
    expect(hintPlatform('win32')).toBe('win32')
    expect(hintPlatform('darwin')).toBe('darwin')
  })

  it('maps each account to the agent that uses it', () => {
    expect(ACCOUNTS.map((a) => [a.label, a.provider])).toEqual([
      ['Claude', 'claude'],
      ['Google', 'antigravity'],
      ['ChatGPT', 'codex'],
    ])
  })
})

describe('installSteps', () => {
  it('says install, then sign in, for a CLI that is not found, naming the desktop app', () => {
    const steps = installSteps(installHint('antigravity', 'win32'), unusableAgent('antigravity', 'agy not on PATH'))
    expect(steps).toHaveLength(2)
    expect(steps[0]!.title).toContain('In PowerShell or Command Prompt, run:')
    expect(steps[0]!.title).toContain('desktop app')
    expect(steps[0]!.command).toBe('powershell -ExecutionPolicy ByPass -c "irm https://antigravity.google/cli/install.ps1 | iex"')
    expect(steps[1]!.command).toBe('agy login')
  })

  it('leaves out the install for a CLI that is found, and the sign-in for one signed in', () => {
    const signedOut = agentStatus('claude', { usable: false, auth: { state: 'signed-out' }, reason: 'claude not logged in' })
    expect(installSteps(installHint('claude', 'darwin'), signedOut).map((s) => s.command)).toEqual(['claude auth login'])
    expect(installSteps(installHint('claude', 'darwin'), agentStatus('claude'))).toEqual([])
  })

  it('gives both steps when nothing is known about the agent', () => {
    expect(installSteps(installHint('codex', 'linux')).map((s) => s.command)).toEqual([
      'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
      'codex login',
    ])
  })
})
