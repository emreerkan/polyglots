import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { configFile } from '../../src/paths.js'
import { configuredModel } from '../../src/agent/providers.js'
import { codexSettings } from '../../src/agent/codex.js'

// The setup gives every test its own home folder as well as its own
// POLYGLOTS_HOME. Code that reads another tool's files, such as antigravity's
// settings, finds them through os.homedir(), and a test that reached the
// developer's own would pass or fail on what that machine has configured.
// While this file is loaded, before any hook has run.
const whileLoading = [homedir(), configFile(), process.env.CODEX_HOME]

describe('the isolated home', () => {
  // onTestFinished runs after every afterEach, the one of the setup included.
  // Three tests removed configFile() there, and with it the settings of
  // whoever ran the suite.
  it('is not the real one after a test either, nor before the first', () => {
    for (const path of whileLoading) expect(path?.startsWith(tmpdir())).toBe(true)
    onTestFinished(() => {
      for (const path of [homedir(), configFile(), process.env.CODEX_HOME]) expect(path?.startsWith(tmpdir())).toBe(true)
    })
  })

  it('is what os.homedir() returns, a temporary folder', () => {
    expect(homedir()).toBe(process.env.POLYGLOTS_HOME)
    expect(homedir().startsWith(tmpdir())).toBe(true)
  })

  it('hides the real antigravity settings, so a test gets only the model it writes', () => {
    expect(configuredModel('antigravity')).toBeUndefined()
    const dir = join(homedir(), '.gemini', 'antigravity-cli')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ model: 'Test Model' }))
    expect(configuredModel('antigravity')).toBe('Test Model')
  })

  // codex finds its config.toml through CODEX_HOME before the home folder, so
  // a developer who exports it would hand every codex test their own model.
  it('points CODEX_HOME into the isolated home, so a test gets only the codex config it writes', () => {
    expect(process.env.CODEX_HOME).toBe(join(homedir(), '.codex'))
    expect(codexSettings()).toEqual({})
    mkdirSync(process.env.CODEX_HOME!, { recursive: true })
    writeFileSync(join(process.env.CODEX_HOME!, 'config.toml'), 'model = "test-model"\n')
    expect(codexSettings()).toEqual({ model: 'test-model' })
  })
})
