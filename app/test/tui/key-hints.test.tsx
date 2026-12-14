import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import chalk from 'chalk'
import React from 'react'
import { Text } from 'ink'
import { Hint } from '../../src/tui/components/Hint.js'
import { LocalePicker } from '../../src/tui/components/LocalePicker.js'
import type { LocaleDataCounts } from '../../src/locale-data.js'
import { cleanup, flat, render } from './helpers.js'

// A key in a hint line inside a screen wears the footer's key colour, so it
// reads as a key at first look rather than as muted prose. Ink colours through
// chalk, which detects no colour support under vitest, so these tests turn
// colour on for their own renders, as the header's key-colour tests do.

afterEach(cleanup)

let level: typeof chalk.level
beforeAll(() => {
  level = chalk.level
  chalk.level = 1
})
afterAll(() => {
  chalk.level = level
})

const cyan = (s: string) => `\u001b[36m${s}\u001b[39m`

const counts: LocaleDataCounts = {
  locale: 'de',
  glossary: 3,
  glossaryEdits: 0,
  tm: 10,
  consistency: 0,
  drafts: 0,
  verdicts: 0,
  rulesFile: false,
  templates: false,
}

const noop = () => {}

describe('key hints', () => {
  it('colours the keys of a hint line and keeps its text as it reads', () => {
    const { lastFrame, rawLastFrame } = render(<Hint>{'↑↓ move · enter open · esc/q back to menu'}</Hint>)
    expect(flat(lastFrame())).toContain('↑↓ move · enter open · esc/q back to menu')
    for (const key of ['↑↓', 'enter', 'esc/q']) expect(rawLastFrame()).toContain(cyan(key))
    expect(rawLastFrame()).not.toContain(cyan('move'))
  })

  it('leaves a segment that does not start with a key uncoloured', () => {
    const { rawLastFrame } = render(<Hint>{'Writing… · the wizard stays · esc or ? to close'}</Hint>)
    expect(rawLastFrame()).not.toContain(cyan('the'))
    expect(rawLastFrame()).toContain(cyan('esc or ?'))
  })

  it('colours only the keys when the line carries prose of its own colour', () => {
    const { lastFrame, rawLastFrame } = render(
      <Text color="yellow">
        Unsaved changes. <Hint plain>{'s save · esc keep editing'}</Hint>
      </Text>,
    )
    expect(flat(lastFrame())).toContain('Unsaved changes. s save · esc keep editing')
    // Inside a coloured line chalk closes the key by reopening the line's
    // colour rather than with a reset, so the key is matched up to the next
    // escape, and the prose after it must be yellow again.
    expect(rawLastFrame()).toContain('\u001b[36ms\u001b[33m save')
    expect(rawLastFrame()).toContain('\u001b[36mesc\u001b[33m keep editing')
  })

  // Two renders: the picker's footer is hidden while the delete box is up,
  // so the box's keys are the only ones on screen then.
  it("colours the locale picker's footer and its delete box like the app footer", () => {
    const picker = (removal?: { counts: typeof counts; phase: 'ask' }) =>
      render(
        <LocalePicker
          current="tr"
          recent={['tr', 'de']}
          {...(removal === undefined ? {} : { removal })}
          onPick={noop}
          onClose={noop}
          onRemove={noop}
          onRemoveYes={noop}
          onRemoveNo={noop}
        />,
      ).rawLastFrame()
    expect(picker()).toContain(cyan('ctrl+d'))
    const box = picker({ counts, phase: 'ask' })
    expect(box).toContain(cyan('y/enter'))
    expect(box).toContain(cyan('n/esc'))
  })
})
