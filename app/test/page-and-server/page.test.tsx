// @vitest-environment happy-dom
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveConfig } from '../../src/config.js'
import { serveJobsDir } from '../../src/paths.js'
import type { JobInfo } from '../../src/serve/api-types.js'
import { loadSecret, localCall } from '../../src/serve/session.js'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { samplePo, tsxCli } from '../integration/helpers.js'
import { EXPORT, heldAgent, isGone, posix, TIMEOUT_MS, trackRun, useRuns } from '../serve/real-runs.js'

// The real page against the real server, once, with a review in a process of
// its own: signed in, a file sent, the numbers seen to move, paused, gone on,
// stopped, and the result. Every part has tests of its own against a fake of
// the other. This one fails when the two have grown apart.
//
// The server is a process, because it cannot be loaded under happy-dom: see
// test/serve/real-runs.ts.

let server: ChildProcess | undefined

useRuns()
afterEach(async () => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.unstubAllGlobals()
  const ending = server
  server = undefined
  if (ending === undefined || ending.exitCode !== null) return
  const ended = new Promise((resolve) => ending.once('exit', resolve))
  ending.kill('SIGTERM')
  await ended
})

/** Starts the server and gives its port, and what it has said went wrong. */
async function startChild(): Promise<{ port: number; errors: () => string }> {
  const child = (server = spawn(process.execPath, [tsxCli, join(import.meta.dirname, 'serve-child.ts')], { stdio: ['ignore', 'pipe', 'pipe'] }))
  let errors = ''
  child.stderr!.on('data', (chunk: Buffer) => (errors += chunk.toString()))
  let said = ''
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout!.on('data', (chunk: Buffer) => {
      said += chunk.toString()
      const at = /http:\/\/127\.0\.0\.1:(\d+)\//.exec(said)
      if (at) resolve(Number(at[1]))
    })
    child.once('exit', (code) => reject(new Error(`the server ended with ${code}: ${said}${errors}`)))
  })
  return { port, errors: () => errors }
}

/** fetch as a page of this server has it. That of happy-dom would refuse another origin, and Node's keeps connections that hold up the end of the server. */
function connect(port: number): void {
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    const body = init.body === undefined || init.body === null ? undefined : Buffer.from(await new Response(init.body).arrayBuffer())
    const method = init.method ?? 'GET'
    const headers = {
      ...Object.fromEntries(new Headers(init.headers)),
      'sec-fetch-site': 'same-origin',
      ...(method === 'GET' ? {} : { origin: `http://127.0.0.1:${port}` }),
    }
    return new Promise<Response>((resolve, reject) => {
      const aborted = () => new DOMException('aborted', 'AbortError')
      const req = request({ host: '127.0.0.1', port, path, method, headers, agent: false }, (res) => {
        const bytes = new ReadableStream<Uint8Array>({
          start(out) {
            let isOver = false
            const end = (how: () => void) => () => {
              if (isOver) return
              isOver = true
              how()
            }
            res.on('data', (chunk: Buffer) => isOver || out.enqueue(new Uint8Array(chunk)))
            res.on('end', end(() => out.close()))
            res.on('error', end(() => out.error(new TypeError('network error'))))
            init.signal?.addEventListener('abort', end(() => out.error(aborted())))
          },
          cancel: () => void req.destroy(),
        })
        const hasBody = res.statusCode !== 204
        resolve(new Response(hasBody ? bytes : null, { status: res.statusCode!, headers: res.headers as Record<string, string> }))
      })
      init.signal?.addEventListener('abort', () => {
        reject(aborted())
        req.destroy()
      })
      req.on('error', reject)
      req.end(body)
    })
  })
}

const main = () => screen.getByRole('main')
const says = (words: string) => waitFor(() => expect(main().textContent!.replace(/\s+/g, ' ')).toContain(words), { timeout: 15_000 })
const button = (name: string) => within(main()).getByRole('button', { name })
/** How many strings the tiles count, the memory's aside. */
const decided = () => [...document.querySelectorAll('.ui-stat')].slice(0, 3).reduce((sum, tile) => sum + Number(tile.querySelector('b')!.textContent), 0)

describe.skipIf(!posix)('the page and the server', () => {
  it('take a review from the sign-in to its result', async () => {
    const agent = heldAgent()
    // Six batches of one string.
    saveConfig({ defaultLocale: 'tr', batchSize: 1 })
    const { port, errors } = await startChild()
    connect(port)

    const { code } = (await localCall(port, loadSecret(), 'POST', '/api/session/code')) as { code: string }
    history.replaceState(null, '', `/auth?code=${code}`)
    await act(() => session.start())
    render(<App />)
    await waitFor(() => expect(screen.getByRole('link', { name: /Türkçe/ })).toBeDefined())
    expect(location.pathname + location.search).toBe('/')

    fireEvent.keyDown(document.body, { key: 'r', code: 'KeyR' })
    await says('Drop a .po file here')
    const input = document.querySelector('input[type="file"]')!
    Object.defineProperty(input, 'files', { value: [new File([readFileSync(samplePo)], EXPORT)], configurable: true })
    fireEvent.change(input)
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'File' }) as HTMLInputElement).value).toBe(EXPORT), { timeout: 5000 })
    fireEvent.click(button('Start the review'))
    await waitFor(() => expect(location.pathname).toMatch(/^\/review\/./), { timeout: 5000 })
    const token = localStorage.getItem(TOKEN_KEY)!
    const [run] = (await (await fetch('/api/runs', { headers: { 'x-polyglots-session': token } })).json()) as JobInfo[]
    trackRun(run!.pid)

    await says('Batch 1 of 6')
    expect(decided()).toBe(0)
    agent.may(1)
    await says('Batch 2 of 6')
    expect(decided()).toBe(1)

    fireEvent.click(button('Pause'))
    await says('pauses after this batch')
    agent.may(2)
    await says('Paused after batch 2 of 6')
    expect(decided()).toBe(2)
    fireEvent.click(button('Resume'))
    await says('Batch 3 of 6')

    fireEvent.click(button('Stop'))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Stop it' }))
    await says('stops after this batch')
    // The run itself has to hear it, or it would go on with the fourth.
    await waitFor(() => expect(readFileSync(join(serveJobsDir(), run!.id, 'events.ndjson'), 'utf8')).toContain('"stopping"'), { timeout: 5000 })
    agent.may('all')
    await says('The review was stopped')
    await says('3 strings are not reviewed')
    expect(button('Review it again')).toBeDefined()

    await isGone(run!.pid)
    expect(location.href).not.toContain(token)
    expect(errors()).toBe('')
  }, TIMEOUT_MS)
})
