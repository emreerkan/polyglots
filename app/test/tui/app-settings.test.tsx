import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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
