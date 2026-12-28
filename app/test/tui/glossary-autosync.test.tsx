import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { App } from '../../src/tui/App.js'
import { saveConfig } from '../../src/config.js'
import { GlossaryInUseError } from '../../src/glossary/editor/during-run.js'
import type { StaleGlossary } from '../../src/glossary/freshness.js'
import type { RemovedEdit } from '../../src/commands/glossary-sync.js'
import { autoSyncDecision } from '../../src/tui/glossary-autosync.js'
import { DEFAULT_TUI_STATE } from '../../src/tui/state.js'
import { cleanup, ESC_DELAY, fakeCommands, flat, makeHome, memoryTuiState, openFromHome, render, tick, waitForText, type Home } from './helpers.js'

let home: Home

beforeEach(async () => {
  home = await makeHome()
  saveConfig({ defaultLocale: 'tr', reviewProvider: 'none' })
})

afterEach(async () => {
  cleanup()
  await home.cleanup()
})

const ES: StaleGlossary = { locale: 'es', syncedAt: Date.UTC(2026, 10, 1), changedAt: Date.UTC(2026, 11, 10) }
const AGED: StaleGlossary = { locale: 'es', syncedAt: Date.UTC(2026, 10, 1) }
const EDIT: RemovedEdit = {
  kind: 'change',
  term: 'post',
  pos: 'noun',
  local: { term: 'post', pos: 'noun', translation: 'gönderi', notes: '' },
  wporg: [{ term: 'post', pos: 'noun', translation: 'yazı', notes: '' }],
}

const settled = () => memoryTuiState({ ...DEFAULT_TUI_STATE, wizard: { ...DEFAULT_TUI_STATE.wizard, dismissed: true } })

// The setting is config.json's autoSyncGlossary, which the app reads from the
// (temporary) config the way the CLI would.
function app(autoSyncGlossary: boolean, overrides: Parameters<typeof fakeCommands>[0] = {}, stale: StaleGlossary[] = [ES]) {
  saveConfig({ autoSyncGlossary })
  const commands = fakeCommands({ ...settled(), ...overrides })
  const view = render(<App commands={commands} glossary={Promise.resolve(stale)} />, { columns: 120, rows: 40 })
  return { ...view, commands }
}

// Leaves home for the App settings screen and comes back, which
// re-renders home with its notes re-read: the moment a second automatic
// attempt would start if nothing remembered the first.
async function leaveAndReturn(stdin: { write: (s: string) => void }, lastFrame: () => string | undefined) {
  await openFromHome(stdin, 'interface')
  await waitForText(() => flat(lastFrame()), 'App settings')
  // App settings sits under a submenu, so esc until home is back.
  for (let i = 0; i < 3 && !flat(lastFrame()).includes('glossary es'); i++) {
    stdin.write('\u001B')
    await tick(ESC_DELAY)
  }
  await waitForText(() => flat(lastFrame()), 'glossary es')
}

describe('autoSyncDecision', () => {
  it('asks when wp.org could not say when the glossary changed', () => {
    expect(autoSyncDecision(AGED, 0, [])).toBe('ask')
  })
  it('asks while a run is going', () => {
    expect(autoSyncDecision(ES, 1, [])).toBe('ask')
  })
  it('asks when it cannot tell whether a run is going', () => {
    expect(autoSyncDecision(ES, 'unknown', [])).toBe('ask')
  })
  it('asks when a local edit would be removed', () => {
    expect(autoSyncDecision(ES, 0, [EDIT])).toBe('ask')
  })
  it('syncs otherwise', () => {
    expect(autoSyncDecision(ES, 0, [])).toBe('sync')
  })
})

describe('automatic glossary sync', () => {
  it('with the setting off, nothing syncs by itself', async () => {
    const { lastFrame, commands } = app(false, { liveRunCount: vi.fn(() => 0) })
    await waitForText(() => flat(lastFrame()), 'glossary es changed on wp.org on 2026-12-10')
    await tick()
    await tick()
    expect(commands.previewGlossarySync).not.toHaveBeenCalled()
    expect(commands.applyGlossarySync).not.toHaveBeenCalled()
  })

  it('with the setting on, a changed glossary with no edits at risk syncs once and says so', async () => {
    const { lastFrame, commands } = app(true, { liveRunCount: vi.fn(() => 0) })
    await waitForText(() => flat(lastFrame()), 'next review and translate runs redo the cache for es')
    expect(flat(lastFrame())).toContain('Synced 42 glossary entries for es')
    await tick()
    await tick()
    expect(commands.previewGlossarySync).toHaveBeenCalledTimes(1)
    expect(commands.applyGlossarySync).toHaveBeenCalledTimes(1)
  })

  // g does nothing while the automatic preview downloads (the locale is
  // already being synced), so a "g sync" hint then would be a key that does
  // not work. The line reads as syncing instead.
  it('shows the line as syncing, without the g hint, while the automatic preview downloads', async () => {
    let answer: (value: { locale: string; entries: never[]; wouldRemove: RemovedEdit[] }) => void = () => undefined
    const previewGlossarySync = vi.fn(() => new Promise<{ locale: string; entries: never[]; wouldRemove: RemovedEdit[] }>((resolve) => (answer = resolve)))
    const { lastFrame } = app(true, { liveRunCount: vi.fn(() => 0), previewGlossarySync })
    await waitForText(() => flat(lastFrame()), 'syncing…')
    expect(flat(lastFrame())).not.toContain('g sync')
    // An edit at risk turns it back into a question: the line and its g return.
    answer({ locale: 'es', entries: [], wouldRemove: [EDIT] })
    await waitForText(() => flat(lastFrame()), 'g sync')
    expect(flat(lastFrame())).not.toContain('syncing…')
  })

  // Not only the locale being synced: g is not offered for any line while
  // the automatic sync is in flight, and comes back when it ends.
  it('hides g from every line and ignores it while the automatic sync runs', async () => {
    const DE: StaleGlossary = { locale: 'de', syncedAt: Date.UTC(2026, 10, 1), changedAt: Date.UTC(2026, 11, 11) }
    let answer: (value: { locale: string; entries: never[]; wouldRemove: RemovedEdit[] }) => void = () => undefined
    const previewGlossarySync = vi.fn(() => new Promise<{ locale: string; entries: never[]; wouldRemove: RemovedEdit[] }>((resolve) => (answer = resolve)))
    const { lastFrame, stdin } = app(true, { liveRunCount: vi.fn(() => 0), previewGlossarySync }, [ES, DE])
    await waitForText(() => flat(lastFrame()), 'syncing…')
    expect(flat(lastFrame())).toContain('glossary de changed on wp.org')
    expect(flat(lastFrame())).not.toContain('g sync')
    stdin.write('g')
    await tick()
    await tick()
    expect(previewGlossarySync).toHaveBeenCalledTimes(1)
    // Turned to ask: the automatic sync has ended, and g is back.
    answer({ locale: 'es', entries: [], wouldRemove: [EDIT] })
    await waitForText(() => flat(lastFrame()), 'g sync')
  })

  it('with the setting on and a live run in another process, the line is shown instead', async () => {
    const { lastFrame, commands } = app(true, { liveRunCount: vi.fn(() => 1) })
    await waitForText(() => flat(lastFrame()), 'glossary es changed on wp.org on 2026-12-10')
    await tick()
    await tick()
    expect(flat(lastFrame())).toContain('g sync')
    expect(commands.applyGlossarySync).not.toHaveBeenCalled()
  })

  // It is no failure: g is there for the moment when the run has ended.
  it('g during a run says why not, and works after it', async () => {
    const applyGlossarySync = vi.fn(() => ({ entries: 2, kept: 0, removed: [] }))
    applyGlossarySync.mockImplementationOnce(() => { throw new GlossaryInUseError('A review of a.po is going.') })
    const { lastFrame, stdin } = app(false, { applyGlossarySync })
    await waitForText(() => flat(lastFrame()), 'g sync')
    stdin.write('g')
    await waitForText(() => flat(lastFrame()), 'A review of a.po is going.')
    expect(flat(lastFrame())).toContain('g sync')
    expect(flat(lastFrame())).not.toContain('could not sync')
    stdin.write('g')
    await waitForText(() => flat(lastFrame()), 'next review and translate runs redo the cache for es')
    expect(flat(lastFrame())).not.toContain('A review of a.po is going.')
  })

  it('with the setting on and a local edit at risk, the line is shown and g still syncs', async () => {
    const previewGlossarySync = vi.fn(async (opts: { locale: string }) => ({ locale: opts.locale, entries: [], wouldRemove: [EDIT] }))
    const { lastFrame, stdin, commands } = app(true, { liveRunCount: vi.fn(() => 0), previewGlossarySync })
    await waitForText(() => flat(lastFrame()), 'glossary es changed on wp.org on 2026-12-10')
    await waitForText(() => String(previewGlossarySync.mock.calls.length), '1')
    await tick()
    expect(commands.applyGlossarySync).not.toHaveBeenCalled()
    expect(flat(lastFrame())).toContain('g sync')
    await leaveAndReturn(stdin, lastFrame)
    await tick()
    expect(previewGlossarySync).toHaveBeenCalledTimes(1)
    stdin.write('g')
    await waitForText(() => flat(lastFrame()), 'next review and translate runs redo the cache for es')
    expect(commands.applyGlossarySync).toHaveBeenCalledTimes(1)
  })

  it('the automatic sync runs at most once per locale per session, also after a failure', async () => {
    const previewGlossarySync = vi.fn(async () => {
      throw new Error('wp.org answered 503')
    })
    const { lastFrame, stdin } = app(true, { liveRunCount: vi.fn(() => 0), previewGlossarySync })
    await waitForText(() => flat(lastFrame()), 'wp.org answered 503')
    await leaveAndReturn(stdin, lastFrame)
    await tick()
    await tick()
    expect(previewGlossarySync).toHaveBeenCalledTimes(1)
  })
})

describe('liveRunCount', () => {
  // The real one, over the temporary home: no jobs.db is no run, and the read
  // must not create the file, which openJobsDb would.
  it('answers 0 without a jobs database, and does not create one', async () => {
    const { defaultCommands } = await import('../../src/tui/commands.js')
    const { jobsDbFile } = await import('../../src/paths.js')
    const { existsSync } = await import('node:fs')
    expect(defaultCommands.liveRunCount()).toBe(0)
    expect(existsSync(jobsDbFile())).toBe(false)
  })

  // A jobs.db that is there but unreadable may hold a run; 0 would let the
  // sync move the cache key under it.
  it('answers unknown for a jobs database it cannot read', async () => {
    const { defaultCommands } = await import('../../src/tui/commands.js')
    const { jobsDbFile } = await import('../../src/paths.js')
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const { dirname } = await import('node:path')
    mkdirSync(dirname(jobsDbFile()), { recursive: true })
    writeFileSync(jobsDbFile(), 'not a database')
    expect(defaultCommands.liveRunCount()).toBe('unknown')
  })
})
