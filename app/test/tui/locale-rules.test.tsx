import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveConfig, unsetConfig } from '../../src/config.js'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import React from 'react'
import { profileFor } from '../../src/audit/rules/profiles.js'
import { localeRulesFile, loadLocaleRules, rulesFingerprint } from '../../src/rules/load.js'
import { hasLocaleRules } from '../../src/tui/setup.js'
import { App } from '../../src/tui/App.js'
import { CommandsProvider, type TuiCommands } from '../../src/tui/commands.js'
import { LocaleRules } from '../../src/tui/screens/LocaleRules.js'
import { installLocaleFixture } from '../locale-fixture.js'
import { ESC_DELAY, fakeCommands, flat, openFromHome, keys, makeHome, render, manifestWith, rulesEntry, tick, waitFor, waitForText, cleanup, type Home } from './helpers.js'

let home: Home

beforeEach(async () => {
  home = await makeHome()
  // Named rather than assumed: polyglots has no default locale (no-locale.test.tsx).
  saveConfig({ defaultLocale: 'tr' })
})

afterEach(async () => {
  cleanup()
  await home.cleanup()
})

function mount(onBack: () => void = () => undefined, overrides: Partial<TuiCommands> = {}) {
  return render(
    <CommandsProvider value={fakeCommands(overrides)}>
      <LocaleRules onBack={onBack} />
    </CommandsProvider>,
  )
}

type View = ReturnType<typeof mount>

async function openLocale(view: View) {
  await waitForText(view.lastFrame, /Built-in rules/)
}

async function select(view: View, label: RegExp) {
  for (let i = 0; i < 20 && !new RegExp(`❯ ${label.source}`).test(view.lastFrame()); i++) {
    view.stdin.write(keys.down)
    await tick()
  }
  view.stdin.write(keys.enter)
  await tick()
}

// The screen once named the built-in pack a file was layered over. The code
// ships none now, so there is nothing to name.
describe('LocaleRules: no pack', () => {
  it('names no pack for a locale without a file', async () => {
    const view = mount()
    await openLocale(view)
    expect(flat(view.lastFrame())).not.toMatch(/\bpacks?\b/i)
  })
})

describe('LocaleRules: opening on the current locale', () => {
  const overviewRows = (frame: string | undefined) =>
    (frame ?? '')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^(❯ )?(Fetch from polyglots-data|Built-in rules|Common mistakes)/.test(l))

  it('opens on the configured locale without asking', async () => {
    const view = mount()
    await waitForText(view.lastFrame, /Built-in rules/)
    expect(flat(view.lastFrame())).toMatch(/tr_TR \(tr\)/)
    expect(view.lastFrame()).not.toContain('Locale:')
  })

  it('still asks when no locale is configured', async () => {
    unsetConfig('defaultLocale')
    const view = mount()
    await waitForText(view.lastFrame, 'Locale:')
  })

  it('puts Fetch from polyglots-data first for maintained rules', async () => {
    const dataClient = { ...fakeCommands().dataClient, manifest: vi.fn(async () => manifestWith({ rules: [rulesEntry()] })) }
    const view = mount(undefined, { dataClient })
    await waitFor(() => overviewRows(view.lastFrame())[0]?.includes('Fetch from polyglots-data') === true)
  })

  it('offers draft rules without selecting them', async () => {
    const dataClient = { ...fakeCommands().dataClient, manifest: vi.fn(async () => manifestWith({ rules: [rulesEntry({ status: 'draft' })] })) }
    const view = mount(undefined, { dataClient })
    await waitForText(view.lastFrame, /Fetch from polyglots-data\s+draft/)
    expect(view.lastFrame()).toMatch(/❯ Built-in rules/)
    view.stdin.write(keys.up)
    await waitForText(view.lastFrame, /❯ Fetch from polyglots-data/)
  })

  it('says there is no data for the locale, and does not let the row be selected', async () => {
    const view = mount()
    await waitForText(view.lastFrame, /Fetch from polyglots-data\s+no data for tr_TR/)
    view.stdin.write(keys.up)
    await tick()
    expect(view.lastFrame()).toMatch(/❯ Built-in rules/)
  })

  // Offline is not "no data": trying again is the way out, so enter still
  // does that.
  it('says it could not connect, and leaves the row there to try again', async () => {
    const dataClient = { ...fakeCommands().dataClient, manifest: vi.fn(async () => Promise.reject(new Error('offline'))) }
    const view = mount(undefined, { dataClient })
    await waitForText(view.lastFrame, /Fetch from polyglots-data\s+could not connect/)
    expect(view.lastFrame()).toMatch(/❯ Built-in rules/)
    view.stdin.write(keys.up)
    await waitForText(view.lastFrame, /❯ Fetch from polyglots-data/)
  })

  it('checks a locale typed at the prompt too', async () => {
    unsetConfig('defaultLocale')
    const dataClient = { ...fakeCommands().dataClient, manifest: vi.fn(async () => manifestWith({ rules: [rulesEntry()] })) }
    const view = mount(undefined, { dataClient })
    await waitForText(view.lastFrame, 'Locale:')
    view.stdin.write('tr')
    await tick()
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, '❯ Fetch from polyglots-data')
  })

  it('holds the place of the row while it checks, so nothing moves when the answer comes', async () => {
    let resolve!: (m: ReturnType<typeof manifestWith>) => void
    const dataClient = { ...fakeCommands().dataClient, manifest: vi.fn(() => new Promise<ReturnType<typeof manifestWith>>((r) => (resolve = r))) }
    const view = mount(undefined, { dataClient })
    await waitForText(view.lastFrame, 'Checking polyglots-data')
    const rowOf = (text: string) => view.lastFrame().split('\n').findIndex((l) => l.includes(text))
    const before = [rowOf('Checking polyglots-data'), rowOf('Built-in rules'), rowOf('Copy to another')]
    view.stdin.write(keys.up)
    await tick()
    expect(view.lastFrame()).toMatch(/❯ Built-in rules/)
    resolve(manifestWith({ rules: [rulesEntry()] }))
    await waitForText(view.lastFrame, 'Fetch from polyglots-data')
    expect([rowOf('Fetch from polyglots-data'), rowOf('Built-in rules'), rowOf('Copy to another')]).toEqual(before)
  })

  it('keeps the cursor on its section when the fetch row moves', async () => {
    let resolve!: (m: ReturnType<typeof manifestWith>) => void
    const dataClient = { ...fakeCommands().dataClient, manifest: vi.fn(() => new Promise<ReturnType<typeof manifestWith>>((r) => (resolve = r))) }
    const view = mount(undefined, { dataClient })
    await waitForText(view.lastFrame, /Built-in rules/)
    for (let i = 0; i < 20 && !/❯ Common mistakes/.test(view.lastFrame() ?? ''); i++) {
      view.stdin.write(keys.down)
      await tick()
    }
    expect(view.lastFrame()).toMatch(/❯ Common mistakes/)
    resolve(manifestWith({ rules: [rulesEntry()] }))
    await waitFor(() => overviewRows(view.lastFrame())[0]?.includes('Fetch from polyglots-data') === true)
    expect(view.lastFrame()).toMatch(/❯ Common mistakes/)
  })
})

describe('LocaleRules: cursor stability', () => {
  const pending = () => {
    let resolve!: (m: ReturnType<typeof manifestWith>) => void
    const dataClient = { ...fakeCommands().dataClient, manifest: vi.fn(() => new Promise<ReturnType<typeof manifestWith>>((r) => (resolve = r))) }
    return { dataClient, answer: () => resolve(manifestWith({ rules: [rulesEntry()] })) }
  }

  it('moves the highlight to the fetch row when it appears before any move', async () => {
    const { dataClient, answer } = pending()
    const view = mount(undefined, { dataClient })
    await waitForText(view.lastFrame, /❯ Built-in rules/)
    answer()
    await waitForText(view.lastFrame, '❯ Fetch from polyglots-data')
    expect(view.lastFrame()).not.toMatch(/❯ Built-in rules/)
  })

  // Built-in rules is where the highlight starts, so having opened it is the
  // only sign that it was chosen.
  it('leaves it on a section already opened, when the answer comes meanwhile', async () => {
    const { dataClient, answer } = pending()
    const view = mount(undefined, { dataClient })
    await waitForText(view.lastFrame, /❯ Built-in rules/)
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, 'space toggle')
    answer()
    await tick()
    expect(view.lastFrame()).toContain('space toggle')
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    await waitForText(view.lastFrame, /❯ Built-in rules/)
    expect(view.lastFrame()).toContain('Fetch from polyglots-data')
  })

  it('moves two rows for two arrow presses with no render between them', async () => {
    const view = mount()
    await waitForText(view.lastFrame, /❯ Built-in rules/)
    view.stdin.write(keys.down)
    view.stdin.write(keys.down)
    await waitForText(view.lastFrame, /❯ Register/)
  })
})

describe('LocaleRules: picking a locale', () => {
  it('opens the configured locale and names its file', async () => {
    const view = mount()
    await openLocale(view)
    expect(flat(view.lastFrame())).toMatch(/tr_TR \(tr\)/)
    // polyglots ships no locale data, so a locale with no file gets the
    // universal checks and nothing more, as rules check says.
    expect(flat(view.lastFrame())).toContain('No file yet: only the universal checks run.')
    expect(flat(view.lastFrame())).not.toMatch(/built-in defaults/)
  })

  it('accepts any spelling of a locale', async () => {
    unsetConfig('defaultLocale')
    const view = mount()
    await waitForText(view.lastFrame, 'Locale:')
    view.stdin.write('nl_NL_formal')
    await tick()
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /nl_NL_formal \(nl\/formal\)/)
  })

  it('refuses a locale wp.org does not list, and stays on the field', async () => {
    unsetConfig('defaultLocale')
    const view = mount()
    await waitForText(view.lastFrame, 'Locale:')
    view.stdin.write('zz')
    await tick()
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /not listed on translate\.wordpress\.org/)
  })

  it('reports a rules file it cannot read instead of editing a guess', async () => {
    const file = localeRulesFile('tr')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, 'rules:\n  enable: [nope]\n', 'utf8')
    const view = mount()
    await waitForText(view.lastFrame, /nope/)
  })
})

// Someone content with the built-in rules has to be able to say so: without
// a file the setup step can never be done, and an unchanged draft is not
// dirty, so s used to do nothing.
describe('LocaleRules: accepting the built-in rules', () => {
  it('offers s on a locale with no file, and saving it finishes the setup step', async () => {
    const view = mount()
    await openLocale(view)
    expect(hasLocaleRules('tr')).toBe(false)
    expect(flat(view.lastFrame())).toMatch(/s save these rules/)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    expect(hasLocaleRules('tr')).toBe(true)
  })

  // The defaults are written commented out, which fingerprints as no file:
  // accepting them must not re-review every file of the locale.
  it('writes the defaults without moving the rules fingerprint', async () => {
    const view = mount()
    await openLocale(view)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    expect(rulesFingerprint(loadLocaleRules('tr'))).toBe('')
    expect(flat(view.lastFrame())).not.toMatch(/next review of every tr file starts over/)
  })

  it('does not offer s again once the file exists and nothing changed', async () => {
    const view = mount()
    await openLocale(view)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    expect(flat(view.lastFrame())).not.toMatch(/s save/)
  })
})

// Turkish without its rules file starts from the universal set like any
// other locale, so title-case is the opt-in rule a team switches on.
describe('LocaleRules: built-in rules', () => {
  it('shows every built-in rule with its state and toggles one', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Built-in rules/)
    await waitForText(view.lastFrame, /title-case/)
    expect(view.lastFrame()).toMatch(/\[ \] title-case/)
    expect(view.lastFrame()).toMatch(/placeholder.*universal/)
    await select(view, /\[ \] title-case/)
    await waitForText(view.lastFrame, /\[x\] title-case/)
  })

  it('names the rule under the cursor and says what it checks', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Built-in rules/)
    await waitForText(view.lastFrame, /title-case/)
    expect(flat(view.lastFrame())).toContain('Placeholder missing or added')
    view.stdin.write(keys.down)
    await waitForText(view.lastFrame, /HTML or link differs/)
    expect(flat(view.lastFrame())).not.toContain('Placeholder missing or added')
  })

  it('saves the toggle so the rule starts running for the locale', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Built-in rules/)
    await select(view, /\[ \] title-case/)
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    await waitForText(view.lastFrame, /unsaved/)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    expect(profileFor('tr').rules.has('title-case')).toBe(true)
    expect(profileFor('tr').rules.has('apostrophe')).toBe(false)
  })
})

describe('LocaleRules: glossary match', () => {
  it('steps the ratio and saves it', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Glossary match/)
    await waitForText(view.lastFrame, /0\.70/)
    view.stdin.write(keys.right)
    await tick()
    view.stdin.write(keys.right)
    await waitForText(view.lastFrame, /0\.80/)
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    expect(loadLocaleRules('tr')?.glossaryStemRatio).toBe(0.8)
  })
})

async function typeInto(view: View, text: string) {
  view.stdin.write(text)
  await tick()
}

describe('LocaleRules: common mistakes', () => {
  it('adds a mistake with its right form and note, and saves it', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Common mistakes/)
    await waitForText(view.lastFrame, /No mistakes yet/)
    view.stdin.write('a')
    await waitForText(view.lastFrame, /Wrong:/)
    await typeInto(view, 'önizleme')
    view.stdin.write(keys.tab)
    await tick()
    await typeInto(view, 'ön izleme')
    view.stdin.write(keys.tab)
    await tick()
    await typeInto(view, 'TDK writes it as two words')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /önizleme → ön izleme/)
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    const p = loadLocaleRules('tr')!.patterns[0]!
    expect(p).toMatchObject({ kind: 'mistake', text: 'önizleme', right: 'ön izleme', note: 'TDK writes it as two words' })
  })

  it('will not add a mistake with nothing to look for', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Common mistakes/)
    view.stdin.write('a')
    await waitForText(view.lastFrame, /Wrong:/)
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Wrong is required/)
  })

  it('edits and deletes a mistake', async () => {
    const file = localeRulesFile('tr')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, 'mistakes:\n  - wrong: önizleme\n  - wrong: eposta\n', 'utf8')
    const view = mount()
    await openLocale(view)
    await select(view, /Common mistakes/)
    await waitForText(view.lastFrame, /eposta/)
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Wrong:/)
    view.stdin.write(keys.tab)
    await tick()
    await typeInto(view, 'e-posta')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /önizleme → e-posta/)
    view.stdin.write(keys.down)
    await tick()
    view.stdin.write('d')
    await waitFor(() => !/eposta/.test(view.lastFrame()))
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    expect(loadLocaleRules('tr')!.patterns.map((p) => [p.text, p.right])).toEqual([['önizleme', 'e-posta']])
  })
})

describe('LocaleRules: proper nouns', () => {
  // From the Turkish rules file, which is where the list comes from now.
  it('starts from the list in the file and adds a name to it', async () => {
    installLocaleFixture('tr_TR.yaml')
    const view = mount()
    await openLocale(view)
    await select(view, /Proper nouns/)
    await waitForText(view.lastFrame, /Always capitalized/)
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Türkiye/)
    view.stdin.write('a')
    await waitForText(view.lastFrame, /Name:/)
    await typeInto(view, 'Anadolu')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Anadolu/)
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    const always = loadLocaleRules('tr')!.properNouns!.always!
    expect(always).toContain('Türkiye')
    expect(always).toContain('Anadolu')
    // The other list was not touched, so it stays as the file had it.
    expect(loadLocaleRules('tr')!.properNouns!.dateOnly).toContain('Ocak')
  })
})

describe('LocaleRules: patterns', () => {
  it('adds a regex fix pattern and saves it', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Patterns/)
    await waitForText(view.lastFrame, /No patterns yet/)
    view.stdin.write('a')
    await waitForText(view.lastFrame, /Text:/)
    view.stdin.write(keys.tab) // Text stays empty
    await tick()
    await typeInto(view, '\\.\\.\\.')
    view.stdin.write(keys.tab) // Ignore case
    await tick()
    view.stdin.write(keys.tab) // Replace
    await tick()
    await typeInto(view, '…')
    view.stdin.write(keys.tab) // Level
    await tick()
    await typeInto(view, 'fix')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /fix/)
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    expect(loadLocaleRules('tr')!.patterns[0]).toMatchObject({ kind: 'pattern', find: '\\.\\.\\.', replace: '…', level: 'fix' })
  })

  // Seen while typing, not when the save is refused.
  it('shows a bad regex as it is typed', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Patterns/)
    view.stdin.write('a')
    await waitForText(view.lastFrame, /Text:/)
    view.stdin.write(keys.tab)
    await tick()
    await typeInto(view, '(unclosed')
    await waitForText(view.lastFrame, /not a valid regular expression/)
  })

  it('refuses a fix pattern without a replacement', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Patterns/)
    view.stdin.write('a')
    await waitForText(view.lastFrame, /Text:/)
    await typeInto(view, 'x')
    for (let i = 0; i < 4; i++) {
      view.stdin.write(keys.tab)
      await tick()
    }
    await typeInto(view, 'fix')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /fix needs a replacement/)
  })
})

describe('LocaleRules: when the source lacks a text', () => {
  // The form once had a field for source only, so editing a pattern rebuilt
  // its when from that field and dropped notSource without a word.
  it('shows notSource and keeps it through an edit', async () => {
    const file = localeRulesFile('tr')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, 'schema: 2\npatterns:\n  - text: blog\n    when: { notSource: blog }\n', 'utf8')
    const view = mount()
    await openLocale(view)
    await select(view, /Patterns/)
    await waitForText(view.lastFrame, /when the source lacks "blog"/)
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /When source lacks:/)
    for (let i = 0; i < 7; i++) {
      view.stdin.write(keys.tab)
      await tick()
    }
    await typeInto(view, 'sitio')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /sitio/)
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    const saved = loadLocaleRules('tr')!.patterns[0]!
    expect(saved).toMatchObject({ text: 'blog', whenNotSource: 'blog' })
    expect(saved.note).toContain('sitio')
    expect(saved).not.toHaveProperty('whenSource')
  })
})

describe('LocaleRules: trying the rules', () => {
  it('shows what fires on a sample under the unsaved rules', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Common mistakes/)
    view.stdin.write('a')
    await waitForText(view.lastFrame, /Wrong:/)
    await typeInto(view, 'önizleme')
    view.stdin.write(keys.enter)
    await tick()
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    await select(view, /Try the rules/)
    await waitForText(view.lastFrame, /Source:/)
    await typeInto(view, 'Preview')
    view.stdin.write(keys.tab)
    await tick()
    await typeInto(view, 'Önizleme')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /custom/)
    expect(flat(view.lastFrame())).toMatch(/"önizleme"/)
  })
})

describe('LocaleRules: guidance', () => {
  it('types guidance over several lines, counts it, and saves it', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Guidance/)
    await waitForText(view.lastFrame, /0 of 1500/)
    await typeInto(view, 'Button labels are imperative.')
    view.stdin.write(keys.enter)
    await tick()
    await typeInto(view, 'Use siz.')
    await waitForText(view.lastFrame, /38 of 1500/)
    view.stdin.write(keys.backspace)
    await waitForText(view.lastFrame, /37 of 1500/)
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    expect(loadLocaleRules('tr')?.guidance).toBe('Button labels are imperative.\nUse siz')
  })

  it('edits saved guidance in the middle, not only at the end', async () => {
    const file = localeRulesFile('tr')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, 'guidance: Use siz.\n', 'utf8')
    const view = mount()
    await openLocale(view)
    await select(view, /Guidance/)
    await waitForText(view.lastFrame, /8 of 1500/)
    for (let i = 0; i < 4; i++) {
      view.stdin.write(keys.right)
      await tick()
    }
    await typeInto(view, 'always ')
    await waitForText(view.lastFrame, /15 of 1500/)
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    expect(loadLocaleRules('tr')?.guidance).toBe('Use always siz.')
  })

  it('warns past the cap', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Guidance/)
    await typeInto(view, 'x'.repeat(1501))
    await waitForText(view.lastFrame, /1501 of 1500/)
    expect(flat(view.lastFrame())).toMatch(/too long/)
  })
})

// The four sections the rules builder edits and the menu once did not: an
// app user should not need a browser to change what their own file says.
describe('LocaleRules: formality, register, capitalization and sentence ends', () => {
  async function saveAndLoad(view: View) {
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    return loadLocaleRules('tr')!
  }

  async function back(view: View) {
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
  }

  it('chooses a formality and saves it under schema 2', async () => {
    const view = mount()
    await openLocale(view)
    expect(flat(view.lastFrame())).toMatch(/Formality +not set/)
    await select(view, /Formality/)
    await waitForText(view.lastFrame, /❯ Not set/)
    view.stdin.write(keys.down)
    await waitForText(view.lastFrame, /❯ Formal/)
    await back(view)
    expect(flat(view.lastFrame())).toMatch(/Formality +formal/)
    const rules = await saveAndLoad(view)
    expect(rules.formality).toBe('formal')
    expect(rules.schema).toBe(2)
  })

  it('types capitalization over several lines, counts it, and saves it', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Capitalization/)
    await waitForText(view.lastFrame, /0 of 2500/)
    await typeInto(view, '- Sentence case.')
    view.stdin.write(keys.enter)
    await tick()
    await typeInto(view, '- No title case.')
    await waitForText(view.lastFrame, /33 of 2500/)
    await back(view)
    expect(flat(view.lastFrame())).toMatch(/Capitalization +33 of 2500/)
    expect((await saveAndLoad(view)).capitalization).toBe('- Sentence case.\n- No title case.\n')
  })

  it('writes the review and the draft register apart', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Register/)
    await waitForText(view.lastFrame, /❯ For the review prompt/)
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /0 of 500/)
    await typeInto(view, 'Use siz.')
    await waitForText(view.lastFrame, /8 of 500/)
    await back(view)
    view.stdin.write(keys.down)
    await waitForText(view.lastFrame, /❯ For the draft prompt/)
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /0 of 500/)
    await typeInto(view, 'Use sen.')
    await back(view)
    await back(view)
    expect((await saveAndLoad(view)).register).toEqual({ audit: 'Use siz.', translate: 'Use sen.' })
  })

  // A file may give one register line for both prompts; the screen shows it
  // in both rows, and leaves the file's one line alone until one is edited.
  it('shows a single register line under both prompts', async () => {
    const file = localeRulesFile('tr')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, 'schema: 2\nregister: Use siz.\n', 'utf8')
    const view = mount()
    await openLocale(view)
    await select(view, /Register/)
    await waitForText(view.lastFrame, /For the review prompt +8 of 500/)
    expect(flat(view.lastFrame())).toMatch(/For the draft prompt +8 of 500/)
  })

  it('sets sentence ends: no final mark, a mark that is not a stop, and a final mark', async () => {
    const view = mount()
    await openLocale(view)
    expect(flat(view.lastFrame())).toMatch(/Sentence ends +not set/)
    await select(view, /Sentence ends/)
    await waitForText(view.lastFrame, /❯ \[ \] The language writes no final mark/)
    view.stdin.write(' ')
    await waitForText(view.lastFrame, /\[x\] The language writes no final mark/)
    view.stdin.write(keys.down)
    await tick()
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Regex:/)
    await typeInto(view, 'X\\.$')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Not a stop +X\\\.\$/)
    view.stdin.write(keys.down)
    await tick()
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Final marks/)
    view.stdin.write('a')
    await waitForText(view.lastFrame, /Final mark \(regex\):/)
    await typeInto(view, '։')
    view.stdin.write(keys.enter)
    await tick()
    await back(view)
    await back(view)
    expect(flat(view.lastFrame())).toMatch(/Sentence ends +no final mark · a mark that is not a stop · 1 final mark/)
    expect((await saveAndLoad(view)).sentenceEnd).toEqual({ unmarked: true, notEnding: 'X\\.$', answers: [{ text: '։' }] })
  })

  it('shows a bad regex for a mark that is not a stop as it is typed', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Sentence ends/)
    view.stdin.write(keys.down)
    await tick()
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Regex:/)
    await typeInto(view, '(unclosed')
    await waitForText(view.lastFrame, /not a valid regular expression/)
  })
})

describe('LocaleRules: copying', () => {
  async function saveOneMistake(view: View) {
    await select(view, /Common mistakes/)
    view.stdin.write('a')
    await waitForText(view.lastFrame, /Wrong:/)
    await typeInto(view, 'önizleme')
    view.stdin.write(keys.enter)
    await tick()
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
  }

  it('copies the saved rules to another locale', async () => {
    const view = mount()
    await openLocale(view)
    await saveOneMistake(view)
    await select(view, /Copy to another locale/)
    await waitForText(view.lastFrame, /To locale:/)
    await typeInto(view, 'az_TR')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Copied tr to az-tr/)
    expect(loadLocaleRules('az-tr')?.patterns.map((p) => p.text)).toEqual(['önizleme'])
  })

  // Copy takes the file on disk; with unsaved edits that is not what is on screen.
  it('asks to save first when there are unsaved edits', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Glossary match/)
    view.stdin.write(keys.right)
    await tick()
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    await select(view, /Copy to another locale/)
    await waitForText(view.lastFrame, /Save first/)
    view.stdin.write(keys.esc)
    await waitForText(view.lastFrame, /Built-in rules/)
  })

  it('will not replace an existing file unless asked', async () => {
    const view = mount()
    await openLocale(view)
    await saveOneMistake(view)
    const file = localeRulesFile('az-tr')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, 'guidance: Mine.\n', 'utf8')
    await select(view, /Copy to another locale/)
    await waitForText(view.lastFrame, /To locale:/)
    await typeInto(view, 'az_TR')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /already exists/)
    expect(await readFile(file, 'utf8')).toBe('guidance: Mine.\n')
    view.stdin.write(keys.tab)
    await tick()
    await typeInto(view, 'y')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Copied tr to az-tr/)
  })
})

describe('LocaleRules: leaving', () => {
  it('asks before discarding unsaved changes, and discards on d', async () => {
    let back = 0
    const view = mount(() => back++)
    await openLocale(view)
    await select(view, /Glossary match/)
    view.stdin.write(keys.right)
    await tick()
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    view.stdin.write(keys.esc)
    await waitForText(view.lastFrame, /Unsaved changes/)
    expect(back).toBe(0)
    view.stdin.write('d')
    await waitFor(() => back === 1)
    expect(loadLocaleRules('tr')).toBeUndefined()
  })

  it('leaves at once when nothing changed', async () => {
    let back = 0
    const view = mount(() => back++)
    await openLocale(view)
    view.stdin.write(keys.esc)
    await waitFor(() => back === 1)
  })

  // Saving re-reviews the locale's files; the person should know before.
  it('says what saving costs', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Glossary match/)
    view.stdin.write(keys.right)
    await tick()
    view.stdin.write(keys.esc)
    await waitForText(view.lastFrame, /next review of every tr file starts over/)
  })

  it('shows why a save failed, and keeps the edits', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Glossary match/)
    view.stdin.write(keys.right)
    await tick()
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    // Someone edits the file in another window meanwhile.
    const file = localeRulesFile('tr')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, 'guidance: Elsewhere.\n', 'utf8')
    view.stdin.write('s')
    await waitForText(view.lastFrame, /changed on disk/)
    expect(await readFile(file, 'utf8')).toBe('guidance: Elsewhere.\n')
    expect(view.lastFrame()).toMatch(/unsaved/)
  })
})

describe('Menu entry', () => {
  it('reaches the locale rules screen', async () => {
    const view = render(<App commands={fakeCommands()} />)
    await tick()
    await openFromHome(view.stdin, 'locale-rules')
    await waitForText(view.lastFrame, /Locale rules/)
  })
})

// A file that does not parse used to stop the screen at the locale prompt
// with the error, so the one repair the screen offers, fetching the
// published file, was out of reach and only the CLI could mend it.
describe('LocaleRules: an invalid rules file', () => {
  const BROKEN = 'schema: 2\nmistakes: [\n'

  async function writeBroken() {
    const path = localeRulesFile('tr')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, BROKEN)
    return path
  }

  function mountWith(overrides: Partial<TuiCommands>) {
    const commands = fakeCommands(overrides)
    const view = render(
      <CommandsProvider value={commands}>
        <LocaleRules onBack={() => undefined} />
      </CommandsProvider>,
    )
    return { ...view, commands }
  }

  it('shows the error with the fetch and builder rows, and nothing to edit', async () => {
    const path = await writeBroken()
    const view = mountWith({})
    await waitForText(view.lastFrame, 'Fetch from polyglots-data')
    const frame = flat(view.lastFrame())
    expect(frame).toContain(path)
    expect(frame).toContain('Open the rules builder in your browser')
    expect(frame).not.toContain('Built-in rules')
    expect(frame).not.toContain('Common mistakes')
    expect(frame).not.toMatch(/s save/)
    // Nothing was written over the file the person has to mend.
    expect(await readFile(path, 'utf8')).toBe(BROKEN)
  })

  it('starts the fetch plan on enter and writes the fetched file over the broken one', async () => {
    const path = await writeBroken()
    const fetched = 'schema: 2\nguidance: Use siz.\n'
    const planRulesFetch = vi.fn(async () => ({
      locale: 'tr',
      path,
      entry: rulesEntry(),
      text: fetched,
      state: 'changed' as const,
      summary: ['guidance changed:', '  Use siz.'],
    }))
    const writeRulesFetch = vi.fn(async (p: { path: string; text: string }) => {
      await writeFile(p.path, p.text)
    })
    const view = mountWith({ planRulesFetch, writeRulesFetch })
    await waitForText(view.lastFrame, '❯ Fetch from polyglots-data')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, 'guidance changed:')
    expect(planRulesFetch).toHaveBeenCalledTimes(1)
    expect((planRulesFetch.mock.calls[0] as unknown[])[0]).toBe('tr')
    view.stdin.write('y')
    await waitForText(view.lastFrame, 'Built-in rules')
    expect(await readFile(path, 'utf8')).toBe(fetched)
    expect(flat(view.lastFrame())).toMatch(/Guidance\s+8 of/)
  })

  it('esc from the fetch returns to the reduced overview', async () => {
    await writeBroken()
    const view = mountWith({})
    await waitForText(view.lastFrame, '❯ Fetch from polyglots-data')
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, 'No polyglots-data entry for tr')
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
    await waitForText(view.lastFrame, '❯ Fetch from polyglots-data')
    expect(flat(view.lastFrame())).toContain('Open the rules builder in your browser')
  })
})

describe('LocaleRules: dates and times, and name order', () => {
  async function saveAndLoad(view: View) {
    view.stdin.write('s')
    await waitForText(view.lastFrame, /Saved/)
    return loadLocaleRules('tr')!
  }

  async function back(view: View) {
    view.stdin.write(keys.esc)
    await tick(ESC_DELAY)
  }

  it('chooses a name order and saves it under schema 3', async () => {
    const view = mount()
    await openLocale(view)
    expect(flat(view.lastFrame())).toMatch(/Name order +not set/)
    await select(view, /Name order/)
    await waitForText(view.lastFrame, /❯ Not set/)
    view.stdin.write(keys.down)
    await waitForText(view.lastFrame, /❯ Given name first/)
    view.stdin.write(keys.down)
    await waitForText(view.lastFrame, /❯ Family name first/)
    await back(view)
    expect(flat(view.lastFrame())).toMatch(/Name order +family-first/)
    const rules = await saveAndLoad(view)
    expect(rules.names).toEqual({ order: 'family-first' })
    expect(rules.schema).toBe(3)
  })

  it('has approved strings reviewed, saves it under schema 5, and takes it out again', async () => {
    const view = mount()
    await openLocale(view)
    expect(flat(view.lastFrame())).toMatch(/Approved strings +trusted/)
    await select(view, /Approved strings/)
    await waitForText(view.lastFrame, /❯ Trust them/)
    view.stdin.write(keys.down)
    await waitForText(view.lastFrame, /❯ Review them/)
    await back(view)
    expect(flat(view.lastFrame())).toMatch(/Approved strings +reviewed/)
    const rules = await saveAndLoad(view)
    expect(rules).toMatchObject({ existingTranslations: 'review', schema: 5 })
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /❯ Review them/)
    view.stdin.write(keys.up)
    await waitForText(view.lastFrame, /❯ Trust them/)
    await back(view)
    expect((await saveAndLoad(view)).existingTranslations).toBeUndefined()
  })

  it('sets the clock, the date order and a format, and saves them under schema 3', async () => {
    const view = mount()
    await openLocale(view)
    expect(flat(view.lastFrame())).toMatch(/Dates and times +not set/)
    await select(view, /Dates and times/)
    await waitForText(view.lastFrame, /❯ Clock +not set/)
    view.stdin.write(keys.right)
    await waitForText(view.lastFrame, /❯ Clock +24h/)
    view.stdin.write(keys.down)
    await tick()
    view.stdin.write(keys.right)
    await waitForText(view.lastFrame, /❯ Date order +dmy/)
    view.stdin.write(keys.down)
    await tick()
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Usual formats/)
    view.stdin.write('a')
    await waitForText(view.lastFrame, /English format:/)
    await typeInto(view, 'F j, Y')
    view.stdin.write(keys.down)
    await tick()
    await typeInto(view, 'j F Y')
    view.stdin.write(keys.enter)
    await tick()
    await back(view)
    await waitForText(view.lastFrame, /Formats +1/)
    await back(view)
    expect(flat(view.lastFrame())).toMatch(/Dates and times +24h · dmy · 1 format/)
    const rules = await saveAndLoad(view)
    expect(rules.dateTime).toEqual({ clock: '24h', order: 'dmy', formats: { 'F j, Y': 'j F Y' } })
    expect(rules.schema).toBe(3)
  })

  // The schema refuses a suggestion the date-format check would report, and
  // the form says so as it is typed rather than at save.
  it('refuses a suggested format the date-format check reports', async () => {
    const view = mount()
    await openLocale(view)
    await select(view, /Dates and times/)
    view.stdin.write(keys.right)
    await waitForText(view.lastFrame, /❯ Clock +24h/)
    view.stdin.write(keys.down)
    await tick()
    view.stdin.write(keys.down)
    await tick()
    view.stdin.write(keys.enter)
    await waitForText(view.lastFrame, /Usual formats/)
    view.stdin.write('a')
    await waitForText(view.lastFrame, /English format:/)
    await typeInto(view, 'Hide all')
    await waitForText(view.lastFrame, /not a PHP date format/)
  })

  it('shows a file’s dateTime and names, and takes them out when set back', async () => {
    const file = localeRulesFile('tr')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, "schema: 3\ndateTime:\n  clock: 24h\nnames:\n  order: given-first\n", 'utf8')
    const view = mount()
    await openLocale(view)
    expect(flat(view.lastFrame())).toMatch(/Dates and times +24h/)
    expect(flat(view.lastFrame())).toMatch(/Name order +given-first/)
    // Dates first: the helper only moves down, and Name order is below.
    await select(view, /Dates and times/)
    await waitForText(view.lastFrame, /❯ Clock +24h/)
    view.stdin.write(keys.left)
    await waitForText(view.lastFrame, /❯ Clock +not set/)
    await back(view)
    await select(view, /Name order/)
    await waitForText(view.lastFrame, /❯ Given name first/)
    view.stdin.write(keys.up)
    await waitForText(view.lastFrame, /❯ Not set/)
    await back(view)
    const rules = await saveAndLoad(view)
    expect(rules.names).toBeUndefined()
    expect(rules.dateTime).toBeUndefined()
  })
})

describe('LocaleRules: the overview in groups', () => {
  const lines = (frame: string) => frame.split('\n').map((l) => l.trim())

  it('sets the published rules apart from building your own, and what comes after', async () => {
    const dataClient = { ...fakeCommands().dataClient, manifest: vi.fn(async () => manifestWith({ rules: [rulesEntry()] })) }
    const view = mount(undefined, { dataClient })
    await waitForText(view.lastFrame, '❯ Fetch from polyglots-data')
    const rows = lines(view.lastFrame())
    const at = (start: string) => rows.findIndex((r) => r.startsWith(start))
    const fetch = at('❯ Fetch from polyglots-data')
    expect(rows.slice(fetch + 1, fetch + 3)).toEqual(['', 'Or build your own rules:'])
    expect(rows[fetch + 3]).toMatch(/^Built-in rules/)
    expect(rows[at('Approved strings') + 1]).toBe('')
    expect(rows[at('Approved strings') + 2]).toMatch(/^Try the rules/)
    expect(rows.slice(at('Try the rules') + 1, at('Try the rules') + 5)).toEqual([
      '',
      'When finished:',
      'Copy to another locale',
      'Open the rules builder in your browser',
    ])
    // Only setup has something to finish.
    expect(view.lastFrame()).not.toContain('Finish setup')
  })
})
