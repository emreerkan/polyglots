import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawn } from 'node:child_process'
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { ignoreClosedPipe } from '../../src/closed-pipe.js'

const tsxCli = createRequire(import.meta.url).resolve('tsx/cli')
const entry = (name: string): string => fileURLToPath(new URL(`../../src/${name}`, import.meta.url))

vi.setConfig({ testTimeout: 30_000 })

let home: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'polyglots-closed-pipe-'))
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

// `polyglots … | head` with the reader already gone. Closing at once, rather
// than after a line or two, takes the race out: every write finds the pipe
// closed, whatever the size of the output or of the pipe's buffer.
function runUnread(script: string, args: string[], output: 'pipe' | 'ignore' = 'pipe'): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tsxCli, entry(script), ...args], {
      env: { ...process.env, POLYGLOTS_HOME: home, DO_NOT_TRACK: '1' },
      stdio: ['ignore', output, output],
    })
    child.stdout?.destroy()
    child.stderr?.destroy()
    child.on('error', reject)
    child.on('exit', (code) => resolve(code))
  })
}

describe('a reader that closes the pipe early', () => {
  it.each(['bin.ts', 'cli.ts'])('does not crash %s', async (script) => {
    expect(await runUnread(script, ['--help'])).toBe(0)
  })

  it('keeps the exit code the command would have had', async () => {
    expect(await runUnread('cli.ts', ['frobnicate'])).toBe(2)
  })

  // The one that costs something: the review stopped where it was, with its
  // run left as running and nothing written.
  it('lets a review finish and write its files', async () => {
    const csv = join(home, 'glossary.csv')
    await writeFile(csv, 'en,tr,pos,description\nplugin,eklenti,noun,\n')
    expect(await runUnread('cli.ts', ['glossary', 'import', csv, '--locale', 'tr'], 'ignore')).toBe(0)
    const po = join(home, 'a.po')
    await writeFile(
      po,
      'msgid ""\nmsgstr ""\n"Language: tr\\n"\n"Content-Type: text/plain; charset=UTF-8\\n"\n"Plural-Forms: nplurals=2; plural=(n > 1);\\n"\n\nmsgid "Hello %s"\nmsgstr "Merhaba"\n',
    )
    expect(await runUnread('cli.ts', ['review', po, '--no-ai'])).toBe(0)
    await expect(access(join(home, 'a-problems.po'))).resolves.toBeUndefined()
  })
})

describe('ignoreClosedPipe', () => {
  it('still throws any other write error', () => {
    const stream = new PassThrough()
    ignoreClosedPipe([stream])
    expect(() => stream.emit('error', Object.assign(new Error('full'), { code: 'ENOSPC' }))).toThrow('full')
    expect(() => stream.emit('error', Object.assign(new Error('gone'), { code: 'EPIPE' }))).not.toThrow()
  })
})
