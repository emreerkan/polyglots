// @vitest-environment happy-dom
import { createServer, type Server } from 'node:http'
import { resolve as resolvePath } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { SignInRequests } from '../../src/serve/api-types.js'
import { startServe, type ServeHandle } from '../../src/serve/server.js'
import { createSessions } from '../../src/serve/session.js'
import { noServices, post, send } from './helpers.js'

// The real server and the real client, over a restart, with somebody else on
// the port in between. The port is fixed, so another user of the computer can
// have it for that time, and is asked by the window that waits.

// By an address that the typecheck does not follow: the page's code needs the
// browser's types, which this program does without, as that one does without
// Node's.
const PAGE = resolvePath('web/lib/session.ts')
interface Session {
  start(): Promise<void>
  state(): { status: string; number?: string; token?: string }
  end(): void
}

let server: ServeHandle | undefined
let listener: Server | undefined
let session: Session | undefined

afterEach(async () => {
  session?.end()
  await server?.close()
  listener?.close()
  vi.unstubAllGlobals()
})

async function start(port: number) {
  const sessions = createSessions(Buffer.alloc(32, 7))
  server = await startServe({ port, routes: [], services: noServices, sessions, assets: { index: Buffer.from(''), get: () => undefined }, openSignIn: () => {} })
  return { port: server.port, headers: { 'x-polyglots-session': sessions.redeem(sessions.issueCode())! } }
}

it('a number that a window showed before a restart does not let in a listener who has hung up', async () => {
  const { port } = await start(0)
  vi.stubGlobal('fetch', async (path: string, init: { body: string }) => {
    const res = await post(port, path, JSON.parse(init.body))
    return new Response(res.status === 204 ? null : res.body, { status: res.status })
  })
  session = ((await import(/* @vite-ignore */ PAGE)) as { createSession(): Session }).createSession()
  await session.start()
  const shown = () => session!.state().number
  const old = shown()
  expect(old).toMatch(/^\d{6}$/)
  const { server: name } = JSON.parse((await post(port, '/api/session/request', { request: 'A'.repeat(43) })).body) as { server: string }
  await server!.close()

  // It answers as the server that is gone did, whose name it had asked for.
  //
  // This is a listener who gives up the connections it has, so the window's
  // next question goes to the real server. It is not one who stops listening
  // and keeps them: a browser would go on asking there, and that one still
  // gets the token (see the head of src/serve/session.ts). The fetch above
  // makes a connection for each question, so this test could not show it.
  let learned: string | undefined
  listener = createServer((req, res) => {
    let body = ''
    req.on('data', (c: Buffer) => (body += c.toString()))
    req.on('end', () => {
      learned = (JSON.parse(body) as { request: string }).request
      res.writeHead(202, { connection: 'close' }).end(JSON.stringify({ pending: true, server: name }))
    })
  })
  await new Promise<void>((resolve) => listener!.listen(port, '127.0.0.1', resolve))
  await vi.waitFor(() => expect(learned).toBeDefined(), { timeout: 3000, interval: 5 })
  listener.closeAllConnections()
  await new Promise<void>((resolve) => listener!.close(() => resolve()))

  const { headers } = await start(port)
  const attack = async () => JSON.parse((await post(port, '/api/session/request', { request: learned })).body) as { number: string }
  expect((await attack()).number).toBe(old)
  await vi.waitFor(() => expect([shown() !== undefined, shown() !== old]).toEqual([true, true]), { timeout: 6000 })
  // They can go on asking with it: it is not the number of the window.
  await attack()
  const { requests } = JSON.parse((await send(port, '/api/session/requests', { headers })).body) as SignInRequests
  const same = requests.filter((r) => r.number === shown())
  expect(same).toHaveLength(1)
  await post(port, `/api/session/requests/${same[0]!.key}/allow`, undefined, headers)
  expect((await post(port, '/api/session/claim', { request: learned })).status).toBe(202)
  await vi.waitFor(() => expect(session!.state()).toEqual({ status: 'signed-in', token: headers['x-polyglots-session'] }), { timeout: 4000 })
}, 20_000)
