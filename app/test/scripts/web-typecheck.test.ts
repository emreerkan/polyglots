import { execFileSync } from 'node:child_process'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')

const program = execFileSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.web.json', '--listFilesOnly'], {
  cwd: ROOT,
  encoding: 'utf8',
})
  .split('\n')
  .filter((line) => line !== '')
  .map((line) => relative(ROOT, line.trim()).replaceAll('\\', '/'))

// What the page is checked with decides what its code may say. With Node's
// types in the program, `process` and `Buffer` typecheck in a screen, and are
// undefined in the browser. An `import type` is enough to bring them.
describe('the typecheck of the page', () => {
  it('has the page in it', () => {
    expect(program).toContain('web/main.tsx')
  })

  it("has none of Node's types", () => {
    expect(program.filter((file) => /@types\/node\//.test(file))).toEqual([])
  })

  // A new line here is a decision: the module must import nothing of Node's,
  // and neither must anything it imports.
  it('has no other file of the app than these', () => {
    expect(program.filter((file) => file.startsWith('src/')).sort()).toEqual([
      'src/commands/translate-counts.ts',
      'src/progress/batch.ts',
      'src/progress/events.ts',
      'src/progress/review.ts',
      'src/progress/time.ts',
      'src/progress/translate.ts',
      'src/serve/api-types.ts',
    ])
  })
})
