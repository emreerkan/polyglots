import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import { nodeVersionProblem } from '../src/node-version.js'

describe('nodeVersionProblem', () => {
  it('names the version needed and the one running when Node is too old', () => {
    expect(nodeVersionProblem('20.20.2', '>=24')).toBe('polyglots needs Node.js 24 or newer. This is Node.js 20.20.2.')
    expect(nodeVersionProblem('9.11.2', '>=24')).toContain('needs Node.js 24')
  })

  it('has nothing to say about the oldest supported version or a newer one', () => {
    expect(nodeVersionProblem('24.0.0', '>=24')).toBeUndefined()
    expect(nodeVersionProblem('26.13.1', '>=24')).toBeUndefined()
  })
})

// Node resolves every static import before it runs a line, so one more here
// could bring back the SyntaxError this file exists to replace.
describe('bin.ts', () => {
  it('statically imports only the version check', async () => {
    const source = await readFile(new URL('../src/bin.ts', import.meta.url), 'utf8')
    const imports = [...source.matchAll(/^import .*from '(.+)'$/gm)].map((m) => m[1])
    expect(imports).toEqual(['./node-version.js'])
  })
})
