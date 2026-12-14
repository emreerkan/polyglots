import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import chalk from 'chalk'
import React from 'react'
import { Footer, Header } from '../../src/tui/components/Chrome.js'
import type { SetupStatus } from '../../src/tui/setup.js'
import { cleanup, flat, render } from './helpers.js'

// The header names the locale every run is for, ahead of the provider, so a
// person who switches locales can see which one a screen is about to act on.

afterEach(cleanup)

const status: SetupStatus = {
  steps: { locale: 'done', provider: 'done', credentials: 'done', glossary: 'done', memory: 'done', rules: 'done' },
  done: 6,
  total: 6,
} as unknown as SetupStatus

describe('Header locale', () => {
  const rows = (frame: string | undefined) => (frame ?? '').split('\n').map((l) => l.replace(/^.*?[█╗╔║╝╚═╔╣╠╩╦░▀▄ ]{6,}/, '').trim())

  it('puts the locale, its name, (l) and the version on wide row 1', () => {
    const { lastFrame } = render(<Header wordmark provider="codex" locale="tr" status={status} />)
    expect(flat(lastFrame())).toContain('locale tr · Turkish (l) · polyglots')
  })

  it('does not print the name twice for an unknown locale', () => {
    const { lastFrame } = render(<Header wordmark provider="codex" locale="xx" status={status} />)
    expect(flat(lastFrame())).toContain('locale xx (l) · polyglots')
  })

  it('shows (p) after the provider when providerKey is set, and not otherwise', () => {
    const on = render(<Header wordmark provider="codex" locale="tr" status={status} providerKey />)
    expect(flat(on.lastFrame())).toContain('review codex (p)')
    cleanup()
    const off = render(<Header wordmark provider="codex" locale="tr" status={status} />)
    expect(flat(off.lastFrame())).toContain('review codex')
    expect(flat(off.lastFrame())).not.toContain('(p)')
    expect(flat(off.lastFrame())).not.toContain('review codex ·')
  })

  it('keeps the locale off the provider row', () => {
    const { lastFrame } = render(<Header wordmark provider="codex" locale="tr" status={status} />)
    expect(flat(lastFrame())).not.toContain('(l) · review')
    expect(rows(lastFrame()).some((r) => r.startsWith('review codex'))).toBe(true)
  })

  it('says locale none (l) when none is configured', () => {
    const { lastFrame } = render(<Header wordmark provider="codex" status={status} />)
    expect(flat(lastFrame())).toContain('locale none (l)')
  })

  it('keeps the locale before the provider in the narrow layout', () => {
    const { lastFrame } = render(<Header wordmark={false} provider="codex" locale="tr" status={status} providerKey />)
    expect(flat(lastFrame())).toContain('locale tr · Turkish (l) · review codex (p)')
  })

  it('never wraps wide row 1: a long name is cut, the id, (l), version and update stay whole', () => {
    const { lastFrame } = render(<Header wordmark provider="codex" locale="pt/ao90" status={status} update="9.9.9" />, {
      columns: 80,
      rows: 24,
    })
    const frame = lastFrame() ?? ''
    // The header is four rows: the wordmark's height, which row 1 must not exceed.
    expect(frame.split('\n').filter((l) => l.trim() !== '')).toHaveLength(4)
    const row1 = frame.split('\n')[0] ?? ''
    for (const part of ['locale pt/ao90', '(l)', 'polyglots', '9.9.9 available']) expect(row1).toContain(part)
  })
})

// The header's key hints are keys like the footer's, so they wear the
// footer's key colour: the letter in the accent, the parentheses muted.
// Ink colours through chalk, which detects no colour support under vitest and
// prints plain text, so these tests turn colour on for their own renders.
describe('Header key colours', () => {
  let level: typeof chalk.level
  beforeAll(() => {
    level = chalk.level
    chalk.level = 1
  })
  afterAll(() => {
    chalk.level = level
  })
  const cyan = (s: string) => `\u001b[36m${s}\u001b[39m`

  it('colours (l) and (p) the way the footer colours a key', () => {
    const header = render(<Header wordmark provider="codex" locale="tr" status={status} providerKey />)
    const footer = render(<Footer keys={[{ keys: 'l', does: 'locale' }]} busy={false} />)
    expect(footer.rawLastFrame()).toContain(cyan('l'))
    expect(header.rawLastFrame()).toContain(cyan('l'))
    expect(header.rawLastFrame()).toContain(cyan('p'))
  })

  // A key nested in the muted parentheses took their dim as well as its own
  // colour, so (l) and (p) were fainter than the footer's keys.
  it('does not dim the key inside the parentheses', () => {
    const header = render(<Header wordmark provider="codex" locale="tr" status={status} providerKey />)
    expect(header.rawLastFrame()).not.toMatch(/\u001b\[2m[^\u001b]*\(\u001b\[36m/)
    expect(header.rawLastFrame()).toContain(`\u001b[2m(\u001b[22m${cyan('l')}`)
  })

  it('colours (l) in the narrow layout and when no locale is set', () => {
    const narrow = render(<Header wordmark={false} provider="codex" locale="tr" status={status} providerKey />)
    expect(narrow.rawLastFrame()).toContain(cyan('l'))
    expect(narrow.rawLastFrame()).toContain(cyan('p'))
    cleanup()
    const none = render(<Header wordmark provider="codex" status={status} />)
    expect(none.rawLastFrame()).toContain(cyan('l'))
  })
})
