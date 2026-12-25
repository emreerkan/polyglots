import { describe, expect, it } from 'vitest'
import { addInstallDirs } from '../../src/agent/install-dirs.js'

// Injected env and home throughout: the real PATH is never read or changed.
describe('addInstallDirs', () => {
  const windows = 'C:\\Users\\ada\\AppData\\Local'

  it('puts the three installers’ folders after the PATH on Windows, under its own name for it', () => {
    const env: NodeJS.ProcessEnv = { Path: 'C:\\Windows', LOCALAPPDATA: windows }
    addInstallDirs(env, 'win32', 'C:\\Users\\ada')
    expect(env).toEqual({
      Path: ['C:\\Windows', 'C:\\Users\\ada\\.local\\bin', `${windows}\\agy\\bin`, `${windows}\\Programs\\OpenAI\\Codex\\bin`].join(';'),
      LOCALAPPDATA: windows,
    })
  })

  it('adds ~/.local/bin elsewhere, and nothing that is there already', () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' }
    addInstallDirs(env, 'darwin', '/Users/ada')
    expect(env.PATH).toBe('/usr/bin:/Users/ada/.local/bin')
    addInstallDirs(env, 'darwin', '/Users/ada')
    expect(env.PATH).toBe('/usr/bin:/Users/ada/.local/bin')
  })

  it('works without a PATH or a LOCALAPPDATA', () => {
    const env: NodeJS.ProcessEnv = {}
    addInstallDirs(env, 'win32', 'C:\\Users\\ada')
    expect(env.PATH).toBe('C:\\Users\\ada\\.local\\bin')
  })
})
