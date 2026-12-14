import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { App } from '../../src/tui/App.js'
import { saveConfig } from '../../src/config.js'
import type { StaleGlossary } from '../../src/glossary/freshness.js'
import { DEFAULT_TUI_STATE } from '../../src/tui/state.js'
import { openDb, replaceGlossary } from '../../src/storage/index.js'
import { cleanup, fakeCommands, flat, makeHome, memoryTuiState, render, tick, waitForText, type Home } from './helpers.js'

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

// Setup dismissed, so the app opens on home rather than the wizard.
const settled = () => memoryTuiState({ ...DEFAULT_TUI_STATE, wizard: { ...DEFAULT_TUI_STATE.wizard, dismissed: true } })

function app(stale: StaleGlossary[], overrides: Parameters<typeof fakeCommands>[0] = {}) {
  const commands = fakeCommands({ ...settled(), ...overrides })
  const view = render(<App commands={commands} glossary={Promise.resolve(stale)} />, { columns: 120, rows: 40 })
  return { ...view, commands }
}

describe('stale glossaries on home', () => {
  it('home shows one line per stale glossary once the check answers', async () => {
    const { lastFrame } = app([ES])
    await waitForText(() => flat(lastFrame()), 'glossary es changed on wp.org on 2026-12-10')
    expect(flat(lastFrame())).toContain('g sync')
  })

  it('g syncs the first stale locale and shows the synced line, the removed edits and the cache note', async () => {
    const applyGlossarySync = vi.fn(() => ({
      entries: 42,
      kept: 1,
      removed: [{ kind: 'change' as const, term: 'post', pos: 'noun', local: { term: 'post', pos: 'noun', translation: 'gönderi', notes: '' }, wporg: [{ term: 'post', pos: 'noun', translation: 'yazı', notes: '' }] }],
    }))
    const { lastFrame, stdin, commands } = app([ES], { applyGlossarySync })
    await waitForText(() => flat(lastFrame()), 'g sync')
    stdin.write('g')
    await waitForText(() => flat(lastFrame()), 'next review and translate runs redo the cache for es')
    const frame = flat(lastFrame())
    expect(frame).toContain('Synced 42 glossary entries for es; kept 1 local edit.')
    expect(frame).toContain('removed local edit: post (noun): gönderi → wp.org: yazı')
    expect(commands.previewGlossarySync).toHaveBeenCalledWith(expect.objectContaining({ locale: 'es' }))
    expect(applyGlossarySync).toHaveBeenCalledTimes(1)
  })

  it('a failed sync keeps the line with the error and does not retry', async () => {
    const previewGlossarySync = vi.fn(async () => {
      throw new Error('wp.org answered 503')
    })
    const { lastFrame, stdin } = app([ES], { previewGlossarySync })
    await waitForText(() => flat(lastFrame()), 'g sync')
    stdin.write('g')
    await waitForText(() => flat(lastFrame()), 'wp.org answered 503')
    stdin.write('g')
    await tick()
    await tick()
    expect(flat(lastFrame())).toContain('glossary es changed on wp.org on 2026-12-10')
    expect(previewGlossarySync).toHaveBeenCalledTimes(1)
  })

  // The check answered nl and es, then nl was synced elsewhere (the Sync
  // glossary screen, another terminal) before home drew: home hides nl and
  // hints g beside es, so g must sync es and not run a second, unasked sync
  // of the hidden nl.
  it('g syncs the locale whose line home shows, not one synced since the check', async () => {
    const db = openDb()
    replaceGlossary(db, 'nl', [{ locale: 'nl', sourceTerm: 'plugin', translation: 'plugin' }])
    // es is still stored as the check found it: a locale missing from a read
    // that worked is one deleted since, and is hidden like a synced one.
    db.prepare("INSERT INTO glossary (locale, source_term, translation, updated_at) VALUES ('es', 'plugin', 'plugin', '2026-11-01T00:00:00Z')").run()
    db.close()
    const NL: StaleGlossary = { locale: 'nl', syncedAt: Date.UTC(2026, 9, 1), changedAt: Date.UTC(2026, 11, 9) }
    const { lastFrame, stdin, commands } = app([NL, ES])
    await waitForText(() => flat(lastFrame()), 'g sync')
    expect(flat(lastFrame())).not.toContain('glossary nl')
    stdin.write('g')
    await waitForText(() => flat(lastFrame()), 'next review and translate runs redo the cache for es')
    expect(commands.previewGlossarySync).toHaveBeenCalledTimes(1)
    expect(commands.previewGlossarySync).toHaveBeenCalledWith(expect.objectContaining({ locale: 'es' }))
  })
})

// While a sync from home is in flight, g is not offered for any line: the
// hint goes from every line and g does nothing, until the sync ends.
describe('g while a glossary sync runs', () => {
  const DE: StaleGlossary = { locale: 'de', syncedAt: Date.UTC(2026, 10, 1), changedAt: Date.UTC(2026, 11, 11) }

  it('a manual sync in flight hides g from every line, and g does nothing until it ends', async () => {
    const answers: Array<(value: { locale: string; entries: never[]; wouldRemove: never[] }) => void> = []
    const previewGlossarySync = vi.fn(
      (opts: { locale: string }) => new Promise<{ locale: string; entries: never[]; wouldRemove: never[] }>((resolve) => answers.push(() => resolve({ locale: opts.locale, entries: [], wouldRemove: [] }))),
    )
    const { lastFrame, stdin } = app([ES, DE], { previewGlossarySync })
    await waitForText(() => flat(lastFrame()), 'g sync')
    stdin.write('g')
    await waitForText(() => flat(lastFrame()), 'syncing…')
    expect(flat(lastFrame())).toContain('glossary de changed on wp.org')
    expect(flat(lastFrame())).not.toContain('g sync')
    stdin.write('g')
    await tick()
    await tick()
    expect(previewGlossarySync).toHaveBeenCalledTimes(1)
    answers[0]!({ locale: 'es', entries: [], wouldRemove: [] })
    await waitForText(() => flat(lastFrame()), 'g sync')
    stdin.write('g')
    await waitForText(() => String(previewGlossarySync.mock.calls.length), '2')
    expect(previewGlossarySync.mock.calls[1]![0]).toEqual(expect.objectContaining({ locale: 'de' }))
  })
})
