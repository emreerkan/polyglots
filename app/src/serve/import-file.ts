import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { trackAgent } from '../agent/children.js'
import type { Locale } from '../types.js'

// A file of the person's own can have 50 MB. Reading it keeps a thread busy
// from its first byte to the last row: 12 seconds were measured for a .tmx of
// that size, and 16 for a .po. In the server nobody could pause or stop a run
// in that time, and `polyglots serve --open` would take the port for another
// program's. So a process of its own reads it.
//
// Not the command `tm import`: it takes its file as a pattern, and says what it
// did in a sentence, which would have to be read back.

export type ImportAnswer = { count: number } | { message: string; code?: string }

/** How to run the module beside this one: as it is when built, through tsx from source, in one process either way, so that ending it ends all of it. */
function launch(): string[] {
  const here = fileURLToPath(import.meta.url)
  const isTs = here.endsWith('.ts')
  const loader = isTs ? ['--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href] : []
  return [...loader, resolve(dirname(here), isTs ? 'import-child.ts' : 'import-child.js')]
}

/**
 * Reads the file, and gives how many entries or terms were in it. Rejects with
 * the reason of the import, its code included, and when the signal ends it.
 * The path and the locale are the server's own, never text of the page's.
 */
export function importFile(kind: 'memory' | 'glossary', file: string, locale: Locale, signal: AbortSignal): Promise<number> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [...launch(), kind, file, locale], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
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
      let answer: ImportAnswer
      try {
        answer = JSON.parse(out) as ImportAnswer
      } catch {
        fail(new Error(signal.aborted ? 'It was stopped.' : `The import ended with ${code ?? 'a signal'}: ${err.trim()}`))
        return
      }
      if ('count' in answer) done(answer.count)
      else fail(Object.assign(new Error(answer.message), answer.code === undefined ? {} : { code: answer.code }))
    })
  })
}
