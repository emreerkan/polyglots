import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { reach, SRC } from '../import-walker.js'

const files = readdirSync(join(SRC, 'serve'), { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => `serve/${f.replaceAll('\\', '/')}`)

// The server calls the terminal app's functions, and must not load its
// screens with them: the command line imports the server, so every command
// would start React and Ink.
describe('src/serve', () => {
  it('has modules to check', () => {
    expect(files).toContain('serve/services.ts')
    expect(files).toContain('serve/api/index.ts')
  })

  it.each(files)('%s reaches no Ink, no React and no screen', (file) => {
    const reached = reach(file)
    expect(reached.foreign.filter((f) => /imports (react|.*\bink\b)/.test(f))).toEqual([])
    expect(reached.files.filter((f) => /^tui\/(components|screens)\//.test(f))).toEqual([])
  })

  // The page is checked with the browser's types, and even a type from a
  // server module would bring in Node's.
  it('has the types of the API in a file that imports nothing', () => {
    expect(readFileSync(join(SRC, 'serve/api-types.ts'), 'utf8')).not.toMatch(/^\s*(import|export .* from)\b|import\(/m)
  })
})
