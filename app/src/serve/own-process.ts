import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { trackAgent } from '../agent/children.js'

// Work that keeps a thread busy from its beginning to its end has no place in
// the server: nobody could pause or stop a run in that time, and `polyglots
// serve --open` would take the port for another program's. It is done by a
// module of this folder in a process of its own, which answers with a line of
// JSON. A process and not a worker thread: one that runs out of memory ends
// alone, and does not take the server with it.

/** How to run a module of this folder: as it is when built, through tsx from source, in one process either way, so that ending it ends all of it. */
function launch(name: string): string[] {
  const here = fileURLToPath(import.meta.url)
  const isTs = here.endsWith('.ts')
  const loader = isTs ? ['--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href] : []
  return [...loader, resolve(dirname(here), `${name}.${isTs ? 'ts' : 'js'}`)]
}

/** It ended without an answer. isOutOfMemory: because it had no memory left, and not by a signal or a fault. */
export class NoAnswer extends Error {
  constructor(message: string, readonly isOutOfMemory: boolean) {
    super(message)
  }
}

export interface OwnProcessOptions {
  /** What it reads from its input. */
  input?: string
  /** Each line `{ "progress": … }` that comes before the answer. */
  onProgress?: (progress: unknown) => void
}

/**
 * Gives what the module answered, which is its last line. Rejects with NoAnswer
 * when there was none, also after the signal has ended it. The arguments are
 * the server's own, never text of the page's.
 */
export function askOwnProcess<T>(name: string, args: readonly string[], signal: AbortSignal, { input = '', onProgress }: OwnProcessOptions = {}): Promise<T> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [...launch(name), ...args], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    // So that it does not outlive the server, which alone knows of it.
    trackAgent(child)
    let rest = ''
    let answer: { value: T } | undefined
    let err = ''
    let isOutOfMemory = false
    const read = (line: string): void => {
      try {
        const said = JSON.parse(line) as T | { progress: unknown }
        if (typeof said === 'object' && said !== null && 'progress' in said) onProgress?.(said.progress)
        else answer = { value: said as T }
      } catch {
        // Half a line of one that was ended, which is no answer.
      }
    }
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      const lines = (rest + text).split('\n')
      rest = lines.pop()!
      lines.forEach(read)
    })
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      err += text
      // Before the cut, since V8 says it first and prints its stack after it.
      isOutOfMemory ||= /heap out of memory/i.test(err)
      err = err.slice(-2000)
    })
    // One that is gone before it has read all of it says why by its end.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    const end = (): void => void child.kill('SIGKILL')
    signal.addEventListener('abort', end, { once: true })
    if (signal.aborted) end()
    child.on('error', fail)
    child.on('close', (code) => {
      signal.removeEventListener('abort', end)
      if (answer !== undefined) done(answer.value)
      else fail(new NoAnswer(signal.aborted ? 'It was stopped.' : `It ended with ${code ?? 'a signal'}: ${err.trim()}`, isOutOfMemory))
    })
  })
}
