import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { antigravityPlan, applyAntigravitySetup } from '../src/agent/antigravity-setup.js'
import { antigravitySettingsFile } from '../src/agent/providers.js'
import { loadConfig, loadSecrets, saveConfig, saveSecret, unsetConfig } from '../src/config.js'
import { loadSettings, saveSettings } from '../src/glossary/editor/store.js'
import { configFile, glossaryEditorSettingsFile, secretsFile } from '../src/paths.js'
import { replaceFile } from '../src/replace-file.js'
import { createTemplate, saveTemplate, templateFile } from '../src/reply/templates.js'
import { openRulesDraft, saveRulesDraft } from '../src/rules/edit.js'
import { loadTuiState, saveTuiState, tuiStateFile } from '../src/tui/state.js'

const mode = (path: string): number => statSync(path).mode & 0o777
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'polyglots-link-'))
})

describe('replaceFile', () => {
  it('writes a new file, and one that is there, and leaves nothing else', () => {
    const file = join(dir, 'a', 'b.json')
    replaceFile(file, 'one')
    replaceFile(file, 'two')
    expect(readFileSync(file, 'utf8')).toBe('two')
    expect(readdirSync(dirname(file))).toEqual(['b.json'])
  })

  it('leaves the old file and no other when it cannot write', () => {
    mkdirSync(join(dir, 'x'))
    expect(() => replaceFile(join(dir, 'x'), 'text')).toThrow()
    expect(readdirSync(dir)).toEqual(['x'])
  })
})

// A link needs a right on Windows that a runner may not have.
describe.skipIf(process.platform === 'win32')('a file that is a link', () => {
  /** Puts a link at the path to a file in a folder of the person's own. */
  const linked = (path: string, content?: string): string => {
    const real = join(dir, 'dotfiles', 'real')
    mkdirSync(dirname(real), { recursive: true })
    mkdirSync(dirname(path), { recursive: true })
    if (content !== undefined) writeFileSync(real, content)
    symlinkSync(real, path)
    return real
  }
  const expectLink = (path: string, real: string): void => {
    expect(readlinkSync(path)).toBe(real)
    expect(readdirSync(dirname(real))).toEqual(['real'])
  }

  it('stays one when a setting is saved or taken away', () => {
    const real = linked(configFile(), '{"batchSize": 10, "defaultLocale": "tr"}')
    saveConfig({ batchSize: 50 })
    expect(JSON.parse(readFileSync(real, 'utf8'))).toMatchObject({ batchSize: 50, defaultLocale: 'tr' })
    unsetConfig('defaultLocale')
    expect(loadConfig().defaultLocale).toBeUndefined()
    expectLink(configFile(), real)
  })

  it('stays one when a key is saved, and only its owner may read the file', () => {
    const real = linked(secretsFile(), 'OTHER=1\n')
    chmodSync(real, 0o644)
    saveSecret('DEEPL_API_KEY', 'abc:fx')
    expect(readFileSync(real, 'utf8')).toBe('OTHER=1\nDEEPL_API_KEY=abc:fx\n')
    expect(loadSecrets().DEEPL_API_KEY).toBe('abc:fx')
    expect(mode(real)).toBe(0o600)
    expectLink(secretsFile(), real)
  })

  it('stays one for the settings of the app and of the glossary editor', () => {
    const real = linked(tuiStateFile(), '{}')
    saveTuiState(loadTuiState())
    expect(readFileSync(real, 'utf8')).toContain('wizard')
    expectLink(tuiStateFile(), real)
    dir = join(dir, 'second')
    const other = linked(glossaryEditorSettingsFile(), '{}')
    saveSettings(loadSettings())
    expect(readFileSync(other, 'utf8')).not.toBe('{}')
    expectLink(glossaryEditorSettingsFile(), other)
  })

  it('stays one for a reply template', () => {
    createTemplate('tr', 'thanks')
    const real = linked(templateFile('tr', 'second'), 'old')
    saveTemplate('tr', 'second', 'new')
    expect(readFileSync(real, 'utf8')).toBe('new')
    expectLink(templateFile('tr', 'second'), real)
  })

  it('stays one for a rules file', async () => {
    const { path } = openRulesDraft('tr')
    const real = linked(path, 'guidance: Old.\n')
    const draft = openRulesDraft('tr')
    await saveRulesDraft(draft, { ...draft.value, guidance: 'New.' })
    expect(readFileSync(real, 'utf8')).toContain('New.')
    expectLink(path, real)
  })

  it('stays one for the settings of agy', async () => {
    const file = antigravitySettingsFile(dir)
    const real = linked(file, '{"theme": "dark"}')
    const exec = async () => ({ code: 0, stdout: '', stderr: '', timedOut: false })
    const plan = antigravityPlan({ home: dir, launch: { command: process.execPath, args: ['x.js'] }, platform: 'linux' })
    const { rules } = await applyAntigravitySetup(plan, { home: dir, exec, bin: 'agy', env: {} })
    expect(rules.state).toBe('done')
    expect(JSON.parse(readFileSync(real, 'utf8'))).toMatchObject({ theme: 'dark', permissions: { allow: expect.any(Array) } })
    expect(readlinkSync(file)).toBe(real)
  })

  it('is followed through a second link and a relative one', () => {
    mkdirSync(join(dir, 'far', 'deep'), { recursive: true })
    symlinkSync(join(dir, 'far', 'deep'), join(dir, 'near'))
    // From where the folder really is: far/real, and not real beside near.
    symlinkSync('../real', join(dir, 'far', 'deep', 'second'))
    symlinkSync('near/second', join(dir, 'first'))
    replaceFile(join(dir, 'first'), 'text')
    expect(readFileSync(join(dir, 'far', 'real'), 'utf8')).toBe('text')
    expect(existsSync(join(dir, 'real'))).toBe(false)
    expect(lstatSync(join(dir, 'first')).isSymbolicLink()).toBe(true)
  })

  it('makes the file that it leads to when there is none yet', () => {
    const real = linked(configFile())
    saveConfig({ batchSize: 50 })
    expect(JSON.parse(readFileSync(real, 'utf8'))).toMatchObject({ batchSize: 50 })
    expectLink(configFile(), real)
  })

  it('keeps the rights of the file unless it is given others', () => {
    const file = join(dir, 'x')
    writeFileSync(file, 'a')
    chmodSync(file, 0o640)
    replaceFile(file, 'b')
    expect(mode(file)).toBe(0o640)
    replaceFile(file, 'c', { mode: 0o600 })
    expect(mode(file)).toBe(0o600)
  })

  // Making the folder would put the settings on the wrong disk, when the one
  // with the real file is not there.
  it('says where it leads when nothing can be written there', () => {
    const file = join(dir, 'x')
    symlinkSync(join(dir, 'gone', 'real'), file)
    expect(() => replaceFile(file, 'text')).toThrow(`${file} is a link to ${join(dir, 'gone', 'real')}, which could not be written: `)
    expect(readlinkSync(file)).toBe(join(dir, 'gone', 'real'))
    expect(existsSync(join(dir, 'gone'))).toBe(false)
  })

  it('is refused when it leads to itself', () => {
    symlinkSync(join(dir, 'b'), join(dir, 'a'))
    symlinkSync(join(dir, 'a'), join(dir, 'b'))
    expect(() => replaceFile(join(dir, 'a'), 'text')).toThrow(/too many links/)
  })
})
