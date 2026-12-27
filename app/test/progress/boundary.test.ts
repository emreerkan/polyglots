import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { reach, SRC } from '../import-walker.js'

const files = readdirSync(join(SRC, 'progress'), { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => `progress/${f.replaceAll('\\', '/')}`)

// The web interface's page computes a run's progress with these same
// functions, bundled for the browser. Neither the terminal's renderer nor
// anything of Node's works there, however many modules away it is imported,
// and nothing in the terminal app would show that one had crept in. No package
// is allowed at all: this is arithmetic over events, and one that it comes to
// need is a decision to make here.
describe('src/progress', () => {
  it('has modules to check', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files)('%s reaches no package, nothing of Node and no terminal screen', (file) => {
    const reached = reach(file)
    expect(reached.foreign).toEqual([])
    expect(reached.files.filter((f) => f.startsWith('tui/'))).toEqual([])
  })
})
