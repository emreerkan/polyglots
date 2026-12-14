import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import React from 'react'
import { saveConfig } from '../../src/config.js'
import type { StaleGlossary } from '../../src/glossary/freshness.js'
import { LocaleDataRemovalError, type LocaleDataCounts } from '../../src/locale-data.js'
import { App } from '../../src/tui/App.js'
import { LocalePicker } from '../../src/tui/components/LocalePicker.js'
import { createActivity } from '../../src/tui/hooks/activity.js'
import { DEFAULT_TUI_STATE, type TuiState } from '../../src/tui/state.js'
import { cleanup, ESC_DELAY, fakeCommands, flat, keys, makeHome, memoryTuiState, openFromHome, render, tick, waitForText, type Home } from './helpers.js'

// ctrl+d in the locale picker deletes what polyglots keeps for the locale
// under the cursor, after a box that says what goes. The deletion itself is
// removeLocaleData's and tested beside it; these hold the picker to asking
// first, refusing when it must, and showing the list as the file now has it.

const CTRL_D = '\u0004'

let home: Home
let cwd: string

beforeEach(async () => {
  home = await makeHome()
  saveConfig({ defaultLocale: 'tr', reviewProvider: 'none' })
  cwd = join(home.path, 'work')
  await mkdir(cwd)
})

afterEach(async () => {
  cleanup()
  await home.cleanup()
})

const state = (recentLocales: string[]): TuiState => ({
  ...DEFAULT_TUI_STATE,
  wizard: { ...DEFAULT_TUI_STATE.wizard, dismissed: true },
  recentLocales,
})

const zero = (locale: string): LocaleDataCounts => ({
  locale,
  glossary: 0,
  glossaryEdits: 0,
  tm: 0,
  consistency: 0,
  drafts: 0,
  verdicts: 0,
  rulesFile: false,
  templates: false,
})

const DE: LocaleDataCounts = { ...zero('de'), glossary: 1342, glossaryEdits: 3, tm: 48210, drafts: 12, verdicts: 40, rulesFile: true, templates: true }

// The fake delete edits the in-memory tui.json the way removeLocaleData edits
// the real one, so the picker's list is what the app read back afterwards.
function app(
  recent: string[],
  overrides: Parameters<typeof fakeCommands>[0] = {},
  extra: { glossary?: Promise<StaleGlossary[]>; activity?: ReturnType<typeof createActivity> } = {},
  size?: { columns: number; rows: number },
) {
  const tui = memoryTuiState(state(recent))
  const removeLocaleData = vi.fn((locale: string) => {
    const s = tui.loadTuiState()
    tui.saveTuiState({ ...s, recentLocales: s.recentLocales.filter((id) => id !== locale) })
    return zero(locale)
  })
  const commands = fakeCommands({
    ...tui,
    localeDataCounts: vi.fn((locale: string) => (locale === 'de' ? DE : zero(locale))),
    removeLocaleData,
    ...overrides,
  })
  const view = render(<App commands={commands} cwd={cwd} {...extra} />, size)
  return { view, commands, tui }
}

async function openPicker(view: ReturnType<typeof render>) {
  await waitForText(view.lastFrame, 'locale tr')
  view.stdin.write('l')
  await waitForText(view.lastFrame, 'Change locale')
}

// The box's text, with the border Ink draws at each wrap taken out.
const text = (frame: string | undefined) => flat(frame).replace(/(\s*│\s*)+/g, ' ')

describe('deleting a locale from the picker', () => {
  it('ctrl+d on another locale opens the box with its counts; y deletes and the picker list loses it', async () => {
    const { view, commands, tui } = app(['de', 'tr'])
    await openPicker(view)
    expect(text(view.lastFrame())).toContain('ctrl+d delete')
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Delete de')
    const box = text(view.lastFrame())
    expect(box).toContain('Delete de · German?')
    expect(box).toContain('1,342 glossary entries')
    expect(box).toContain('3 local glossary edits')
    expect(box).toContain('48,210 translation memory rows')
    expect(box).toContain('the rules file')
    expect(box).toContain('12 drafts')
    expect(box).toContain('40 verdicts')
    // Zero counts are not listed.
    expect(box).not.toContain('consistency cache')
    expect(box).toContain('Kept: run history, reply templates.')
    expect(box).toContain('y/enter delete · n/esc keep')
    // The search took nothing from the chord.
    expect(box).toMatch(/Search: (?!d)/)
    view.stdin.write('y')
    await waitForText(view.lastFrame, 'Deleted de.')
    expect(commands.removeLocaleData).toHaveBeenCalledWith('de')
    expect(text(view.lastFrame())).not.toMatch(/de de_DE/)
    expect(text(view.lastFrame())).toMatch(/tr tr_TR current/)
    expect(text(view.lastFrame())).toContain('Change locale')
    expect(tui.loadTuiState().recentLocales).toEqual(['tr'])
  })

  it('shows Deleting… while the delete runs', async () => {
    const { view } = app(['de', 'tr'])
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Delete de')
    view.stdin.write('y')
    await waitForText(view.lastFrame, 'Deleted de.')
    expect(view.frames.some((f) => f.includes('Deleting…'))).toBe(true)
  })

  it('ctrl+d on the current locale refuses: change to another locale first', async () => {
    const { view, commands } = app(['de', 'tr'])
    await openPicker(view)
    view.stdin.write(keys.down)
    await tick()
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Change to another locale first.')
    expect(text(view.lastFrame())).not.toContain('y/enter delete')
    expect(commands.localeDataCounts).not.toHaveBeenCalled()
  })

  it('ctrl+d while a run is going in another process refuses', async () => {
    const { view, commands } = app(['de', 'tr'], { liveRunCount: vi.fn(() => 1) })
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'A review or translate is running; delete after it ends.')
    expect(text(view.lastFrame())).not.toContain('y/enter delete')
  })

  it('ctrl+d when runs cannot be checked refuses as if one were going', async () => {
    const { view } = app(['de', 'tr'], { liveRunCount: vi.fn(() => 'unknown' as const) })
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Could not check for a running review or translate')
    expect(text(view.lastFrame())).not.toContain('y/enter delete')
  })

  it('ctrl+d while a job is going in this app refuses', async () => {
    const activity = createActivity()
    const { view, commands } = app(['de', 'tr'], {}, { activity })
    activity.begin()
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'A job is running; delete after it ends.')
    expect(commands.localeDataCounts).not.toHaveBeenCalled()
  })

  it('a run that starts while the box is open refuses the y', async () => {
    let running = 0
    const { view, commands } = app(['de', 'tr'], { liveRunCount: vi.fn(() => running) })
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'y/enter delete')
    running = 1
    view.stdin.write('y')
    await waitForText(view.lastFrame, 'A review or translate is running; delete after it ends.')
    expect(commands.removeLocaleData).not.toHaveBeenCalled()
  })

  it('ctrl+d on a locale whose glossary is syncing refuses', async () => {
    const ES: StaleGlossary = { locale: 'es', syncedAt: Date.UTC(2026, 10, 1), changedAt: Date.UTC(2026, 11, 10) }
    // A sync that never ends, so it is in flight when the picker opens.
    const previewGlossarySync = vi.fn(() => new Promise<never>(() => {}))
    const { view, commands } = app(['es', 'tr'], { previewGlossarySync }, { glossary: Promise.resolve([ES]) })
    await waitForText(() => flat(view.lastFrame()), 'g sync')
    view.stdin.write('g')
    await tick(20)
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'The glossary for es is syncing; delete after it ends.')
    expect(commands.localeDataCounts).not.toHaveBeenCalled()
  })

  it('n and esc close the box and delete nothing', async () => {
    const { view, commands } = app(['de', 'tr'])
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'y/enter delete')
    view.stdin.write('n')
    await tick()
    expect(text(view.lastFrame())).not.toContain('y/enter delete')
    // n was the box's, not the search's.
    expect(text(view.lastFrame())).toMatch(/de de_DE/)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'y/enter delete')
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(text(view.lastFrame())).not.toContain('y/enter delete')
    // esc closed the box, and the picker stays.
    expect(text(view.lastFrame())).toContain('Change locale')
    expect(commands.removeLocaleData).not.toHaveBeenCalled()
  })

  // y and n before the next render: the box still reads ask to both, and an
  // explicit n must win over a delete that has not started yet.
  // Written back to back, with no await between: a chunk 'yn' would arrive
  // as one pasted input that matches neither key.
  it('y then n before a render deletes nothing', async () => {
    const { view, commands, tui } = app(['de', 'tr'])
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'y/enter delete')
    view.stdin.write('y')
    view.stdin.write('n')
    await tick(250)
    expect(commands.removeLocaleData).not.toHaveBeenCalled()
    expect(text(view.lastFrame())).not.toContain('y/enter delete')
    expect(tui.loadTuiState().recentLocales).toEqual(['de', 'tr'])
  })

  it('y twice before a render deletes once', async () => {
    const { view, commands } = app(['de', 'tr'])
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'y/enter delete')
    view.stdin.write('y')
    view.stdin.write('y')
    await waitForText(view.lastFrame, 'Deleted de.')
    await tick(250)
    expect(commands.removeLocaleData).toHaveBeenCalledTimes(1)
  })

  // App settings stays mounted under the picker, since a delete
  // changes neither the screen nor the locale, and it used to save the
  // tui.json it read at mount, putting the deleted locale back.
  it('a setting toggled after a delete does not bring the locale back', async () => {
    const { view, tui } = app(['de', 'tr'])
    await waitForText(view.lastFrame, 'locale tr')
    await openFromHome(view.stdin, 'interface')
    await waitForText(() => flat(view.lastFrame()), 'App settings')
    view.stdin.write('l')
    await waitForText(view.lastFrame, 'Change locale')
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'y/enter delete')
    view.stdin.write('y')
    await waitForText(view.lastFrame, 'Deleted de.')
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(flat(view.lastFrame())).not.toContain('Change locale')
    view.stdin.write(' ')
    await tick(20)
    const saved = tui.loadTuiState()
    expect(saved.settings.exitSummary).toBe(!DEFAULT_TUI_STATE.settings.exitSummary)
    expect(saved.recentLocales).toEqual(['tr'])
  })

  it('a locale only in the recent list shows the all-zero box and y removes it from the list', async () => {
    const { view, commands, tui } = app(['nl', 'tr'])
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Nothing is stored for nl; y removes it from the list.')
    expect(text(view.lastFrame())).not.toContain('Kept:')
    view.stdin.write('y')
    await waitForText(view.lastFrame, 'Deleted nl.')
    expect(commands.removeLocaleData).toHaveBeenCalledWith('nl')
    expect(text(view.lastFrame())).not.toMatch(/nl nl_NL/)
    expect(tui.loadTuiState().recentLocales).toEqual(['tr'])
  })

  it('a failed delete shows the error in the box and changes nothing else', async () => {
    const { view } = app(['de', 'tr'], {
      removeLocaleData: vi.fn(() => {
        throw new Error('database is locked')
      }),
    })
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'y/enter delete')
    view.stdin.write('y')
    await waitForText(view.lastFrame, 'Could not delete de: database is locked')
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(text(view.lastFrame())).not.toContain('database is locked')
    expect(text(view.lastFrame())).toMatch(/de de_DE/)
  })

  // The databases are committed before the files are touched, so a failure
  // there comes after the memory has gone. "Could not delete" would tell the
  // person their data is still there.
  it('a delete whose file cleanup fails says the data was deleted, and drops the locale from the list', async () => {
    const { view } = app(['de', 'tr'], {
      removeLocaleData: vi.fn(() => {
        throw new LocaleDataRemovalError('EPERM: operation not permitted', true, undefined)
      }),
    })
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'y/enter delete')
    view.stdin.write('y')
    await waitForText(view.lastFrame, 'Deleted the data for de, but its file cleanup failed: EPERM: operation not permitted')
    expect(text(view.lastFrame())).not.toContain('Could not delete')
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(text(view.lastFrame())).not.toMatch(/de de_DE/)
  })

  // Found by search, holding nothing and not in the recent list: there is
  // nothing for y to do, so the box must not offer it.
  it('a searched locale with nothing stored and not in recent says only that, and y does nothing', async () => {
    const { view, commands } = app(['de', 'tr'])
    await openPicker(view)
    view.stdin.write('nl_NL')
    await waitForText(view.lastFrame, 'nl_NL')
    await tick()
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Nothing is stored for nl.')
    expect(text(view.lastFrame())).not.toContain('removes it from the list')
    expect(text(view.lastFrame())).toContain('n/esc close')
    view.stdin.write('y')
    await tick()
    await tick()
    expect(commands.removeLocaleData).not.toHaveBeenCalled()
    view.stdin.write('n')
    await tick()
    expect(text(view.lastFrame())).not.toContain('Nothing is stored for nl.')
  })

  // enter is y's alias in the box and esc is n's, so the box names both. The
  // picker's own enter (change locale) and esc (close) are the box's while
  // it is up.
  it('names enter and esc beside y and n in the box', async () => {
    const { view } = app(['de', 'tr'])
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Delete de')
    expect(text(view.lastFrame())).toContain('y/enter delete · n/esc keep')
  })

  it('enter deletes once the box is open, and the picker stays', async () => {
    const { view, commands, tui } = app(['de', 'tr'])
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Delete de')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, 'Deleted de.')
    expect(commands.removeLocaleData).toHaveBeenCalledTimes(1)
    expect(commands.removeLocaleData).toHaveBeenCalledWith('de')
    expect(text(view.lastFrame())).toContain('Change locale')
    // The enter was the box's: the locale did not change.
    expect(text(view.lastFrame())).toContain('locale tr')
    expect(tui.loadTuiState().recentLocales).toEqual(['tr'])
  })

  it('enter twice before a render deletes once', async () => {
    const { view, commands } = app(['de', 'tr'])
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Delete de')
    view.stdin.write(keys.enter)
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, 'Deleted de.')
    await tick(250)
    expect(commands.removeLocaleData).toHaveBeenCalledTimes(1)
  })

  // Deleting… is one synchronous call after a paint, and nothing answers in
  // between: an enter then must not start a second delete. Held at the
  // component, where the phase can be set without racing the timer.
  it('enter does nothing while Deleting… is shown', async () => {
    const onRemoveYes = vi.fn()
    const onRemoveNo = vi.fn()
    const view = render(
      <LocalePicker
        current="tr"
        recent={['de', 'tr']}
        removal={{ counts: DE, phase: 'deleting' }}
        onPick={vi.fn()}
        onClose={vi.fn()}
        onRemove={vi.fn()}
        onRemoveYes={onRemoveYes}
        onRemoveNo={onRemoveNo}
      />,
    )
    await waitForText(view.lastFrame, 'Deleting…')
    view.stdin.write(keys.enter)
    view.stdin.write('y')
    await tick(ESC_DELAY)
    expect(onRemoveYes).not.toHaveBeenCalled()
    expect(text(view.lastFrame())).not.toContain('y/enter')
  })

  it('a run that starts while the box is open refuses the enter', async () => {
    let running = 0
    const { view, commands } = app(['de', 'tr'], { liveRunCount: vi.fn(() => running) })
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Delete de')
    running = 1
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, 'A review or translate is running; delete after it ends.')
    expect(commands.removeLocaleData).not.toHaveBeenCalled()
  })

  // With no y offered, enter must not stand in for it, and must not fall
  // through to the search under the box and change the locale either.
  it('enter on a box that offers no y does nothing, and esc closes it', async () => {
    const save = vi.fn(saveConfig)
    const { view, commands } = app(['de', 'tr'], { saveConfig: save })
    await openPicker(view)
    view.stdin.write('nl_NL')
    await waitForText(view.lastFrame, 'nl_NL')
    await tick()
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Nothing is stored for nl.')
    expect(text(view.lastFrame())).toContain('n/esc close')
    expect(text(view.lastFrame())).not.toContain('y/enter')
    view.stdin.write(keys.enter)
    await tick()
    await tick()
    expect(commands.removeLocaleData).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(text(view.lastFrame())).toContain('Nothing is stored for nl.')
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(text(view.lastFrame())).not.toContain('Nothing is stored for nl.')
    expect(text(view.lastFrame())).toContain('Change locale')
  })

  it('in the failed box enter does nothing and esc closes it', async () => {
    const removeLocaleData = vi.fn(() => {
      throw new Error('database is locked')
    })
    const { view } = app(['de', 'tr'], { removeLocaleData })
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'Delete de')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, 'Could not delete de: database is locked')
    expect(text(view.lastFrame())).toContain('n/esc close')
    view.stdin.write(keys.enter)
    await tick(250)
    expect(removeLocaleData).toHaveBeenCalledTimes(1)
    expect(text(view.lastFrame())).toContain('database is locked')
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(text(view.lastFrame())).not.toContain('database is locked')
    expect(text(view.lastFrame())).toContain('Change locale')
  })

  it('ctrl+d with no search match says there is nothing to delete', async () => {
    const { view, commands } = app(['de', 'tr'])
    await openPicker(view)
    view.stdin.write('zzzzqq')
    await tick()
    await tick()
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'No locale matches to delete.')
    expect(commands.localeDataCounts).not.toHaveBeenCalled()
  })

  it('after a delete, the glossary notes for that locale are dropped from home', async () => {
    const ES: StaleGlossary = { locale: 'es', syncedAt: Date.UTC(2026, 10, 1), changedAt: Date.UTC(2026, 11, 10) }
    const { view } = app(['es', 'tr'], {}, { glossary: Promise.resolve([ES]) })
    await waitForText(() => flat(view.lastFrame()), 'glossary es changed on wp.org')
    await openPicker(view)
    view.stdin.write(CTRL_D)
    await waitForText(view.lastFrame, 'y/enter delete')
    view.stdin.write('y')
    await waitForText(view.lastFrame, 'Deleted es.')
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(flat(view.lastFrame())).not.toContain('Change locale')
    expect(flat(view.lastFrame())).not.toContain('glossary es changed on wp.org')
  })

  // The box is a dialog over the picker: only its own keys show while it is
  // up, it covers the list rather than pushing the picker taller, and it
  // stays inside the picker's frame at the smallest sizes the app draws.
  describe('drawn over the picker', () => {
    const PICKER_FOOTER = 'type to search · ↑↓ choose · enter change · ctrl+d delete · esc close'

    it('hides the picker footer while the box is open and brings it back after n and esc', async () => {
      const { view } = app(['de', 'tr'])
      await openPicker(view)
      expect(text(view.lastFrame())).toContain(PICKER_FOOTER)
      view.stdin.write(CTRL_D)
      await waitForText(view.lastFrame, 'y/enter delete')
      expect(text(view.lastFrame())).not.toContain('ctrl+d delete')
      expect(text(view.lastFrame())).not.toContain('type to search')
      view.stdin.write('n')
      await tick()
      expect(text(view.lastFrame())).toContain(PICKER_FOOTER)
      view.stdin.write(CTRL_D)
      await waitForText(view.lastFrame, 'y/enter delete')
      expect(text(view.lastFrame())).not.toContain('ctrl+d delete')
      view.stdin.write(keys.esc)
      await tick(ESC_DELAY)
      expect(text(view.lastFrame())).toContain(PICKER_FOOTER)
    })

    it('hides the picker footer in the failed and cleanup-failed boxes too', async () => {
      for (const phase of ['deleting', 'failed', 'cleanup-failed'] as const) {
        const view = render(
          <LocalePicker
            current="tr"
            recent={['de', 'tr']}
            removal={phase === 'deleting' ? { counts: DE, phase } : { counts: DE, phase, error: 'database is locked' }}
            onPick={vi.fn()}
            onClose={vi.fn()}
            onRemove={vi.fn()}
            onRemoveYes={vi.fn()}
            onRemoveNo={vi.fn()}
          />,
        )
        await tick()
        expect(text(view.lastFrame())).toContain('Change locale')
        expect(text(view.lastFrame())).not.toContain('ctrl+d delete')
        cleanup()
      }
    })

    it('covers the list instead of pushing the picker taller, and closing it leaves nothing behind', async () => {
      const { view } = app(['de', 'tr', 'nl', 'fr', 'es', 'it', 'pt', 'ja'])
      await openPicker(view)
      const before = view.lastFrame()
      // The picker's rows, from its top border to its bottom one.
      const pickerRows = (frame: string) => {
        const lines = frame.split('\n')
        const top = lines.findIndex((l, i) => /^╭/.test(l) && /Change locale/.test(lines[i + 1] ?? ''))
        return lines.findIndex((l, i) => i > top && /^╰/.test(l)) - top + 1
      }
      view.stdin.write(CTRL_D)
      await waitForText(view.lastFrame, 'y/enter delete')
      const open = view.lastFrame()
      // The box sits where the list was: the rows it covers do not show
      // through, and the search line above it stays.
      expect(open).toContain('Search:')
      expect(text(open)).not.toMatch(/nl nl_NL/)
      expect(text(open)).not.toMatch(/fr fr_FR/)
      // In flow the box would add its whole height, eleven rows and a gap.
      // Over the list it adds only what it needs past the list's eight rows.
      expect(pickerRows(before)).toBeGreaterThan(0)
      expect(pickerRows(open) - pickerRows(before)).toBeLessThan(11)
      view.stdin.write('n')
      await tick()
      expect(view.lastFrame()).toBe(before)
    })

    for (const size of [
      { columns: 80, rows: 24 },
      { columns: 60, rows: 20 },
    ]) {
      it(`fits inside the picker's frame at ${size.columns}x${size.rows}`, async () => {
        const { view } = app(['de', 'tr'], {}, {}, size)
        await openPicker(view)
        view.stdin.write(CTRL_D)
        await waitForText(view.lastFrame, 'y/enter delete')
        const lines = view.lastFrame().split('\n')
        for (const line of lines) expect([...line].length).toBeLessThanOrEqual(size.columns)
        const box = text(view.lastFrame())
        expect(box).toContain('Delete de · German?')
        expect(box).toContain('Kept: run history, reply templates.')
        expect(box).toContain('y/enter delete · n/esc keep')
        // The box's own frame sits inside the picker's: indented past the
        // picker's border, and closed before the picker's bottom border.
        // The column between the two borders is the list's, showing at the
        // side of the box, so it may hold the list's cursor.
        const boxTop = lines.findIndex((l) => /^│.+╭/.test(l))
        const boxBottom = lines.findIndex((l) => /^│.+╰/.test(l))
        const pickerBottom = lines.findIndex((l, i) => i > boxBottom && /^\s*╰/.test(l))
        expect(boxTop).toBeGreaterThan(-1)
        expect(boxBottom).toBeGreaterThan(boxTop)
        expect(pickerBottom).toBeGreaterThan(boxBottom)
        expect(lines[boxTop + 1]).toMatch(/^│.+│ Delete de · German\?\s+│\s+│$/)
      })
    }
  })
})
