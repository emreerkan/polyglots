import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import React from 'react'
import { saveConfig } from '../../src/config.js'
import type { RulesFetchPlan } from '../../src/commands/rules-fetch.js'
import { localeRulesFile } from '../../src/rules/load.js'
import { CommandsProvider, type TuiCommands } from '../../src/tui/commands.js'
import { LocaleRules } from '../../src/tui/screens/LocaleRules.js'
import { RULES_WRITTEN_DELAY, Wizard } from '../../src/tui/screens/Wizard.js'
import type { SetupStatus } from '../../src/tui/setup.js'
import { LOCALE_STEPS } from '../../src/tui/state.js'
import { ESC_DELAY, cleanup, fakeCommands, flat, keys, makeHome, manifestWith, render, rulesEntry, tick, waitForText, type Home } from './helpers.js'

let home: Home

beforeEach(async () => {
  home = await makeHome()
  saveConfig({ defaultLocale: 'tr', usageStats: false })
})

afterEach(async () => {
  cleanup()
  await home.cleanup()
})

const STATUS: SetupStatus = {
  steps: { locale: 'done', provider: 'done', keys: 'done', glossary: 'done', memory: 'done', rules: 'missing' },
  done: 5,
  total: 6,
}

function plan(): RulesFetchPlan {
  return {
    locale: 'tr',
    path: localeRulesFile('tr'),
    entry: rulesEntry(),
    text: 'schema: 2\nguidance: Use siz.\n',
    state: 'changed',
    summary: ['guidance changed:', '  new text'],
  }
}

// The rules step is the last of a change of locale's walk, so advancing from
// it ends the walk: onDone counts the advances.
function mountWizard(overrides: Partial<TuiCommands> = {}) {
  const onAdvance = vi.fn()
  const onDone = vi.fn()
  const view = render(
    <CommandsProvider value={fakeCommands(overrides)}>
      <Wizard start="rules" steps={LOCALE_STEPS} status={STATUS} onRecord={() => undefined} onAdvance={onAdvance} onDone={onDone} />
    </CommandsProvider>,
  )
  return { ...view, onAdvance, onDone }
}

type View = ReturnType<typeof mountWizard>

const listed = () => ({ ...fakeCommands().dataClient, manifest: vi.fn(async () => manifestWith({ rules: [rulesEntry()] })) })

async function fetchAndWrite(view: View) {
  await waitForText(view.lastFrame, /Built-in rules/)
  await waitForText(view.lastFrame, '❯ Fetch from polyglots-data')
  view.stdin.write(keys.enter)
  await waitForText(view.lastFrame, 'guidance changed:')
  view.stdin.write('y')
}

const writesFile = vi.fn(async (p: RulesFetchPlan) => {
  await mkdir(dirname(p.path), { recursive: true })
  await writeFile(p.path, p.text)
})

describe('the wizard rules step after a write', () => {
  it('says the save succeeded, refreshes the header at once, and moves on after the delay', async () => {
    const view = mountWizard()
    await waitForText(view.lastFrame, /Built-in rules/)
    view.stdin.write('s')
    await waitForText(view.lastFrame, '✓ Saved tr_TR.yaml. Locale rules are set up.')
    expect(view.onAdvance).toHaveBeenCalled()
    expect(view.onDone).not.toHaveBeenCalled()
    await tick(RULES_WRITTEN_DELAY + 100)
    expect(view.onDone).toHaveBeenCalledTimes(1)
  })

  it('does the same after writing a fetched file', async () => {
    const view = mountWizard({ dataClient: listed(), planRulesFetch: vi.fn(async () => plan()), writeRulesFetch: writesFile })
    await fetchAndWrite(view)
    await waitForText(view.lastFrame, '✓ Wrote tr_TR.yaml. Locale rules are set up.')
    expect(view.onDone).not.toHaveBeenCalled()
    await tick(RULES_WRITTEN_DELAY + 100)
    expect(view.onDone).toHaveBeenCalledTimes(1)
  })

  it('shows a failed write and stays on the step', async () => {
    const view = mountWizard({
      dataClient: listed(),
      planRulesFetch: vi.fn(async () => plan()),
      writeRulesFetch: vi.fn(async () => {
        throw new Error('disk full')
      }),
    })
    await fetchAndWrite(view)
    await waitForText(view.lastFrame, 'disk full')
    await tick(RULES_WRITTEN_DELAY + 100)
    expect(flat(view.lastFrame())).not.toContain('Locale rules are set up')
    expect(view.onAdvance).not.toHaveBeenCalled()
    expect(view.onDone).not.toHaveBeenCalled()
  })

  // An edit typed in the delay would be left unsaved, and the wizard would
  // then leave without the unsaved-changes prompt: so no key but esc works.
  it('ignores keys that would edit during the delay, and still advances once', async () => {
    const view = mountWizard()
    await waitForText(view.lastFrame, /Built-in rules/)
    view.stdin.write('s')
    await waitForText(view.lastFrame, 'Locale rules are set up.')
    const before = flat(view.lastFrame())
    // enter would open the highlighted Built-in rules list, space toggle a rule in it.
    view.stdin.write(keys.enter)
    await tick()
    view.stdin.write(' ')
    await tick()
    view.stdin.write(keys.down)
    await tick()
    expect(flat(view.lastFrame())).toBe(before)
    expect(view.onDone).not.toHaveBeenCalled()
    await tick(RULES_WRITTEN_DELAY + 100)
    expect(view.onDone).toHaveBeenCalledTimes(1)
  })

  it('advances once when esc comes during the delay', async () => {
    const view = mountWizard()
    await waitForText(view.lastFrame, /Built-in rules/)
    view.stdin.write('s')
    await waitForText(view.lastFrame, 'Locale rules are set up.')
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    expect(view.onDone).toHaveBeenCalledTimes(1)
    await tick(RULES_WRITTEN_DELAY + 100)
    expect(view.onDone).toHaveBeenCalledTimes(1)
  })
})

describe('Finish setup in the wizard rules step', () => {
  const toFinish = async (view: View) => {
    for (let i = 0; i < 20 && !/❯ Finish setup/.test(view.lastFrame()); i++) {
      view.stdin.write(keys.down)
      await tick()
    }
    expect(view.lastFrame()).toMatch(/❯ Finish setup/)
    view.stdin.write(keys.enter)
    await tick()
  }

  it('ends the step', async () => {
    const view = mountWizard()
    await waitForText(view.lastFrame, /Built-in rules/)
    await toFinish(view)
    expect(view.onDone).toHaveBeenCalledTimes(1)
  })

  it('asks about unsaved changes first', async () => {
    const view = mountWizard()
    await waitForText(view.lastFrame, /❯ Built-in rules/)
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, 'space toggle')
    view.stdin.write(' ')
    await tick()
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    await waitForText(view.lastFrame, 'unsaved changes')
    await toFinish(view)
    await waitForText(view.lastFrame, 'd discard and leave')
    expect(view.onDone).not.toHaveBeenCalled()
  })
})

describe('LocaleRules from the menu after a write', () => {
  it('stays on the screen, with the plain notice', async () => {
    const onBack = vi.fn()
    const view = render(
      <CommandsProvider value={fakeCommands()}>
        <LocaleRules onBack={onBack} />
      </CommandsProvider>,
    )
    await waitForText(view.lastFrame, /Built-in rules/)
    view.stdin.write('s')
    await waitForText(view.lastFrame, 'Saved tr_TR.yaml.')
    await tick(RULES_WRITTEN_DELAY + 100)
    expect(onBack).not.toHaveBeenCalled()
    expect(flat(view.lastFrame())).not.toContain('Locale rules are set up')
    expect(flat(view.lastFrame())).toMatch(/Built-in rules/)
  })
})
