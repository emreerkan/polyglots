import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { reach } from '../import-walker.js'

// The website's rules builder bundles these modules for the browser, so the
// builder validates with the app's own schema and parser instead of a copy.
// Nothing they reach may need Node: a node: import fails the site's build, and
// a package with Node internals fails it in the browser instead, which nobody
// sees until a person opens the page. Walked statically, as the bundler does.
const ENTRIES = ['rules/emit.ts', 'rules/parse.ts', 'rules/builder-url.ts', 'rules/names.ts', 'rules/probes.ts', 'wporg/locales.ts', 'audit/rules/text.ts']
const PACKAGES = new Set(['zod', 'yaml'])

describe('modules the rules builder bundles', () => {
  it.each(ENTRIES)('%s reaches nothing that needs Node', (entry) => {
    expect(reach(entry, { packages: PACKAGES }).foreign).toEqual([])
  })

  // A module that only needs Node for its side effect, or loads it lazily,
  // fails the bundle as surely as one that names it in a from clause.
  it('sees a side-effect import and a dynamic import', () => {
    const root = mkdtempSync(join(tmpdir(), 'browser-safe-'))
    try {
      writeFileSync(join(root, 'entry.ts'), "import { x } from './lazy.js'\nimport 'node:fs'\nexport const y = x\n")
      writeFileSync(join(root, 'lazy.ts'), "export const x = async () => (await import('node:path')).sep\n")
      expect(reach('entry.ts', { root }).foreign.sort()).toEqual(['entry.ts imports node:fs', 'lazy.ts imports node:path'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
