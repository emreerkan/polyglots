import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')

/** The files that a program has, from the folder of the app. */
const filesOf = (config: string): string[] =>
  execFileSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', config, '--listFilesOnly'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => relative(ROOT, line.trim()).replaceAll('\\', '/'))

const program = filesOf('tsconfig.web.json')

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
      'src/audit/categories.ts',
      'src/commands/translate-counts.ts',
      'src/progress/batch.ts',
      'src/progress/clock.ts',
      'src/progress/events.ts',
      'src/progress/fetch.ts',
      'src/progress/items.ts',
      'src/progress/review.ts',
      'src/progress/time.ts',
      'src/progress/translate.ts',
      'src/report/words.ts',
      'src/rules/names.ts',
      'src/serve/api-types.ts',
    ])
  })
})

// The two documents in a frame that take their code from src/stats/page and
// src/glossary/editor/page. That code reaches Node's types by `import type`,
// and one such line would let `process` pass in every screen.
describe('the documents with code from src', () => {
  const OWN = ['web/embed/stats', 'web/embed/glossary']
  /** What a config says, which can have comments between its lines. */
  const listIn = (config: string, name: string): string[] => {
    const text = readFileSync(join(ROOT, config), 'utf8').replace(/^\s*\/\/.*$/gm, '')
    return (JSON.parse(text) as Record<string, string[]>)[name]!
  }

  it('are the only ones that the program of the page leaves out', () => {
    expect(listIn('tsconfig.web.json', 'exclude')).toEqual(OWN)
  })

  it('are checked by a program of their own, which npm run typecheck has', () => {
    expect(listIn('tsconfig.embed.json', 'include')).toEqual(expect.arrayContaining([...OWN, 'test/embed']))
    expect(listIn('tsconfig.test.json', 'exclude')).toContain('test/embed')
    expect(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts.typecheck).toContain('tsc -p tsconfig.embed.json')
    expect(filesOf('tsconfig.embed.json').some((file) => file.includes('@types/node/'))).toBe(true)
  })
})
