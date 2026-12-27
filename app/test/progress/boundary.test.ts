import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const PROGRESS = fileURLToPath(new URL('../../src/progress/', import.meta.url))

// Static imports and re-exports, bare imports, and dynamic ones: type-only
// imports are held to the rule too, since a type taken from a screen is still
// the dependency pointing the wrong way.
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g

const files = readdirSync(PROGRESS, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))

// The web interface computes a run's progress with these same functions, and
// neither its server nor its page can load the terminal's renderer. One import
// of a screen from here would bring Ink with it, and nothing in the terminal
// app would show it.
describe('src/progress', () => {
  it('has modules to check', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files)('%s imports no Ink, no React and nothing from the terminal app', (file) => {
    const specifiers = [...readFileSync(join(PROGRESS, file), 'utf8').matchAll(SPECIFIER)].map((m) => m[1]!)
    const terminal = specifiers.filter((s) => /^(ink|react)(\/|-|$)/.test(s) || s.includes('/tui/'))
    expect(terminal).toEqual([])
  })
})
