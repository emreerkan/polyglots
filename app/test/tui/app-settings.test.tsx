import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import React from 'react'
import { App } from '../../src/tui/App.js'
import { loadConfig, saveConfig } from '../../src/config.js'
import { paletteEntries } from '../../src/tui/components/Overlays.js'
import { DEFAULT_TUI_STATE } from '../../src/tui/state.js'
import { cleanup, fakeCommands, flat, keys, makeHome, memoryTuiState, render, tick, waitForText, type Home } from './helpers.js'

// The settings for the app itself, on Configuration under s. It was called
// Interface settings under i; the screen holds what only the app does.

let home: Home

beforeEach(async () => {
  home = await makeHome()
  saveConfig({ defaultLocale: 'tr', reviewProvider: 'none' })
})

afterEach(async () => {
  cleanup()
  await home.cleanup()
})

function app() {
  const state = memoryTuiState({ ...DEFAULT_TUI_STATE, wizard: { ...DEFAULT_TUI_STATE.wizard, dismissed: true } })
  const commands = fakeCommands({ ...state })
  return { ...render(<App commands={commands} />, { columns: 120, rows: 40 }), state }
}

describe('App settings', () => {
  it('opens from Configuration with s, under its new name', async () => {
    const { stdin, lastFrame } = app()
    await waitForText(() => flat(lastFrame()), 'Translate a .po file')
    stdin.write('c')
    await waitForText(() => flat(lastFrame()), 'App settings')
    expect(flat(lastFrame())).not.toContain('Interface settings')
    stdin.write('s')
    await tick()
    await waitForText(() => flat(lastFrame()), 'Print the last output path after quitting')
    expect(flat(lastFrame())).toContain('App settings')
  })

  it('is named App settings in the palette', () => {
    const labels = paletteEntries().map((e) => e.label)
    expect(labels).toContain('Configuration › App settings')
    expect(labels.join('\n')).not.toContain('Interface')
  })
})

// The automatic glossary sync is a config key, so the screen's toggle for it
// reads and writes config.json, and tui.json is left as it was.
describe('App settings: automatic glossary sync', () => {
  it('toggles autoSyncGlossary in the config, not in tui.json', async () => {
    const { stdin, lastFrame, state } = app()
    await waitForText(() => flat(lastFrame()), 'Translate a .po file')
    stdin.write('c')
    await waitForText(() => flat(lastFrame()), 'App settings')
    stdin.write('s')
    await waitForText(() => flat(lastFrame()), 'Sync a changed glossary by itself')
    expect(flat(lastFrame())).toContain('[ ] Sync a changed glossary by itself')
    stdin.write(keys.down)
    await tick()
    stdin.write(keys.enter)
    await waitForText(() => flat(lastFrame()), '[x] Sync a changed glossary by itself')
    expect(loadConfig().autoSyncGlossary).toBe(true)
    expect(JSON.stringify(state.saveTuiState.mock.calls)).not.toContain('autoSyncGlossary')
    stdin.write(keys.enter)
    await waitForText(() => flat(lastFrame()), '[ ] Sync a changed glossary by itself')
    expect(loadConfig().autoSyncGlossary).toBe(false)
  })

  it('shows a value set from the CLI', async () => {
    saveConfig({ autoSyncGlossary: true })
    const { stdin, lastFrame } = app()
    await waitForText(() => flat(lastFrame()), 'Translate a .po file')
    stdin.write('c')
    await waitForText(() => flat(lastFrame()), 'App settings')
    stdin.write('s')
    await waitForText(() => flat(lastFrame()), '[x] Sync a changed glossary by itself')
  })
})

// The key was in config.json all along, and the app offered no way to it: a
// person who always reviews 100 at a time changed it on every run's form.
describe('App settings: default batch size', () => {
  async function open(patch: Parameters<typeof saveConfig>[0] = {}) {
    saveConfig(patch)
    const view = app()
    await waitForText(() => flat(view.lastFrame()), 'Translate a .po file')
    view.stdin.write('c')
    await waitForText(() => flat(view.lastFrame()), 'App settings')
    view.stdin.write('s')
    await waitForText(() => flat(view.lastFrame()), 'Default batch size')
    view.stdin.write(keys.down)
    view.stdin.write(keys.down)
    await tick()
    return view
  }

  it('steps through the sizes the run forms offer, and saves each to the config', async () => {
    const { stdin, lastFrame, state } = await open()
    expect(flat(lastFrame())).toContain('Default batch size: 25 entries')
    stdin.write(keys.right)
    stdin.write(keys.right)
    stdin.write(keys.right)
    await waitForText(() => flat(lastFrame()), 'Default batch size: 100 entries')
    expect(loadConfig().batchSize).toBe(100)
    // The last size is the last: → again does not wrap to 10.
    stdin.write(keys.right)
    await tick()
    expect(loadConfig().batchSize).toBe(100)
    stdin.write(keys.left)
    await waitForText(() => flat(lastFrame()), 'Default batch size: 75 entries')
    expect(JSON.stringify(state.saveTuiState.mock.calls)).not.toContain('batchSize')
  })

  it('goes round with enter, and keeps a size of the person’s own in the list', async () => {
    const { stdin, lastFrame } = await open({ batchSize: 80 })
    stdin.write(keys.enter)
    await waitForText(() => flat(lastFrame()), 'Default batch size: 100 entries')
    stdin.write(keys.enter)
    await waitForText(() => flat(lastFrame()), 'Default batch size: 10 entries')
    stdin.write(keys.left)
    await tick()
    for (let i = 0; i < 4; i++) stdin.write(keys.right)
    await waitForText(() => flat(lastFrame()), 'Default batch size: 80 entries')
  })

  it('says when the size costs antigravity more, as the run forms do', async () => {
    const { stdin, lastFrame } = await open({ reviewProvider: 'antigravity' })
    expect(flat(lastFrame())).not.toContain('Raise the batch size')
    stdin.write(keys.left)
    await waitForText(() => flat(lastFrame()), 'Raise the batch size')
  })

  it('leaves the size alone while another setting is highlighted', async () => {
    const { stdin } = await open()
    stdin.write(keys.up)
    await tick()
    stdin.write(keys.right)
    await tick()
    expect(loadConfig().batchSize).toBe(25)
  })
})

describe('App settings: folder for fetched files', () => {
  async function open() {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'polyglots-cwd-')))
    mkdirSync(join(cwd, 'exports'))
    const state = memoryTuiState({ ...DEFAULT_TUI_STATE, wizard: { ...DEFAULT_TUI_STATE.wizard, dismissed: true } })
    const view = render(<App cwd={cwd} commands={fakeCommands({ ...state })} />, { columns: 200, rows: 50 })
    await waitForText(() => flat(view.lastFrame()), 'Translate a .po file')
    view.stdin.write('c')
    await waitForText(() => flat(view.lastFrame()), 'App settings')
    view.stdin.write('s')
    await waitForText(() => flat(view.lastFrame()), 'Folder for fetched files')
    for (let i = 0; i < 3; i++) view.stdin.write(keys.down)
    await tick()
    return { ...view, cwd }
  }

  it('is the folder the app runs in until one is chosen, and backspace goes back to it', async () => {
    const { stdin, lastFrame, cwd } = await open()
    expect(flat(lastFrame())).toContain('Folder for fetched files: the folder polyglots runs in')
    stdin.write(keys.enter)
    await waitForText(() => flat(lastFrame()), 'use this folder')
    expect(flat(lastFrame())).toContain(`Browsing ${cwd}`)
    // Past "use this folder" and "..", into exports, and then that folder.
    stdin.write(keys.down)
    await tick()
    stdin.write(keys.down)
    await tick()
    stdin.write(keys.enter)
    await waitForText(() => flat(lastFrame()), `Browsing ${join(cwd, 'exports')}`)
    stdin.write(keys.enter)
    await waitForText(() => flat(lastFrame()), `Folder for fetched files: ${join(cwd, 'exports')}`)
    expect(loadConfig().fetchDir).toBe(join(cwd, 'exports'))
    stdin.write('\u007f')
    await waitForText(() => flat(lastFrame()), 'Folder for fetched files: the folder polyglots runs in')
    expect(loadConfig().fetchDir).toBeUndefined()
  })

  it('leaves the picker with escape, changing nothing and staying on the screen', async () => {
    const { stdin, lastFrame } = await open()
    stdin.write(keys.enter)
    await waitForText(() => flat(lastFrame()), 'use this folder')
    stdin.write(keys.esc)
    await waitForText(() => flat(lastFrame()), 'Default batch size')
    expect(loadConfig().fetchDir).toBeUndefined()
  })
})
