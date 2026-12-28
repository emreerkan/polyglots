import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { trackAgent } from '../agent/children.js'

// Work that keeps a thread busy from its beginning to its end has no place in
// the server: nobody could pause or stop a run in that time, and `polyglots
// serve --open` would take the port for another program's. It is done by a
// module of this folder in a process of its own, which answers with one line
// of JSON. A process and not a worker thread: one that runs out of memory ends
// alone, and does not take the server with it.

/** How to run a module of this folder: as it is when built, through tsx from source, in one process either way, so that ending it ends all of it. */
function launch(name: string): string[] {
  const here = fileURLToPath(import.meta.url)
  const isTs = here.endsWith('.ts')
  const loader = isTs ? ['--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href] : []
  return [...loader, resolve(dirname(here), `${name}.${isTs ? 'ts' : 'js'}`)]
}

/** It ended without an answer, as one does that has no memory left. */
export class NoAnswer extends Error {}

/**
 * Gives what the module answered. Rejects with NoAnswer when there was none,
 * also after the signal has ended it. The arguments are the server's own, never
 * text of the page's.
 */
export function askOwnProcess<T>(name: string, args: readonly string[], signal: AbortSignal): Promise<T> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [...launch(name), ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    // So that it does not outlive the server, which alone knows of it.
    trackAgent(child)
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text))
    child.stderr.setEncoding('utf8').on('data', (text: string) => (err = (err + text).slice(-2000)))
    const end = (): void => void child.kill('SIGKILL')
    signal.addEventListener('abort', end, { once: true })
    if (signal.aborted) end()
    child.on('error', fail)
    child.on('close', (code) => {
      signal.removeEventListener('abort', end)
      let answer: T
      try {
        answer = JSON.parse(out) as T
      } catch {
        fail(new NoAnswer(signal.aborted ? 'It was stopped.' : `It ended with ${code ?? 'a signal'}: ${err.trim()}`))
        return
      }
      done(answer)
    })
  })
}
