import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchControlFile } from '../src/run-control-file.js'
import { createRunControl } from '../src/run-control.js'

// Long enough for many polls at the interval the tests ask for.
const POLL_MS = 5
const manyPolls = () => new Promise((resolve) => setTimeout(resolve, POLL_MS * 20))

let dir: string
let file: string
let unwatch: () => void

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'polyglots-control-file-'))
  file = join(dir, 'control')
  unwatch = () => {}
})

afterEach(async () => {
  unwatch()
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
})

describe('watchControlFile', () => {
  it('drives the control with each word', async () => {
    const control = createRunControl()
    unwatch = watchControlFile(file, control, { pollMs: POLL_MS })
    expect(control.state).toBe('running')
    await writeFile(file, 'pause')
    await vi.waitFor(() => expect(control.state).toBe('paused'))
    await writeFile(file, 'resume')
    await vi.waitFor(() => expect(control.state).toBe('running'))
    await writeFile(file, 'stop')
    await vi.waitFor(() => expect(control.state).toBe('stopping'))
  })

  it('ignores the space and line end around a word', async () => {
    const control = createRunControl()
    unwatch = watchControlFile(file, control, { pollMs: POLL_MS })
    await writeFile(file, '  pause \r\n')
    await vi.waitFor(() => expect(control.state).toBe('paused'))
  })

  it('releases a parked gate with stop', async () => {
    const control = createRunControl()
    unwatch = watchControlFile(file, control, { pollMs: POLL_MS })
    await writeFile(file, 'pause')
    await vi.waitFor(() => expect(control.state).toBe('paused'))
    const gate = control.gate()
    await writeFile(file, 'stop')
    expect(await gate).toBe('stop')
  })

  // Whoever starts the run can write the word before the run is watching.
  it('obeys a word that was there before it, at once', async () => {
    await writeFile(file, 'stop')
    const control = createRunControl()
    unwatch = watchControlFile(file, control, { pollMs: 60_000 })
    expect(control.state).toBe('stopping')
  })

  it('does nothing for a missing file, a missing folder, an unknown word or a folder', async () => {
    const control = createRunControl()
    const heard = vi.fn()
    control.subscribe(heard)
    const stops = [file, join(dir, 'none', 'control'), dir].map((path) => watchControlFile(path, control, { pollMs: POLL_MS }))
    unwatch = () => stops.forEach((stop) => stop())
    await manyPolls()
    await writeFile(file, 'halt')
    await manyPolls()
    await writeFile(file, '')
    await manyPolls()
    expect(heard).not.toHaveBeenCalled()
  })

  it('finds a file whose folder was made after it started', async () => {
    const control = createRunControl()
    const late = join(dir, 'late', 'control')
    unwatch = watchControlFile(late, control, { pollMs: POLL_MS })
    await mkdir(join(dir, 'late'))
    await writeFile(late, 'stop')
    await vi.waitFor(() => expect(control.state).toBe('stopping'))
  })

  // A review can have both the file and the keys. The word stays in the file
  // after it was obeyed, and must not undo a key pressed since.
  it('obeys a word once, not at every poll', async () => {
    const control = createRunControl()
    unwatch = watchControlFile(file, control, { pollMs: POLL_MS })
    await writeFile(file, 'pause')
    await vi.waitFor(() => expect(control.state).toBe('paused'))
    control.resume()
    await manyPolls()
    expect(control.state).toBe('running')
  })

  // Written again on every try: a watch takes a moment to be in place.
  it('sees a change without waiting for the poll', async () => {
    const control = createRunControl()
    unwatch = watchControlFile(file, control, { pollMs: 60_000 })
    await vi.waitFor(
      async () => {
        await writeFile(file, 'pause')
        expect(control.state).toBe('paused')
      },
      { timeout: 4_000, interval: 50 },
    )
  })

  it('stops watching when told to', async () => {
    const control = createRunControl()
    watchControlFile(file, control, { pollMs: POLL_MS })()
    await writeFile(file, 'stop')
    await manyPolls()
    expect(control.state).toBe('running')
  })
})
