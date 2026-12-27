import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../../src/serve/api/index.js'
import { createBusy } from '../../src/serve/busy.js'
import { startServe, type ServeHandle } from '../../src/serve/server.js'
import { createSessions, localCall } from '../../src/serve/session.js'
import { post, wait } from './helpers.js'
import { fakeJobs, fakeServices } from './services.js'

const secret = Buffer.alloc(32, 7)
let server: ServeHandle | undefined
afterEach(async () => {
  await server?.close()
  server = undefined
})

describe('POST /api/system/stop', () => {
  async function start(runs = 0) {
    const busy = createBusy()
    const jobs = fakeJobs()
    const sessions = createSessions(secret)
    server = await startServe({
      port: 0,
      routes,
      services: fakeServices({ jobs, busy }),
      sessions,
      assets: { index: Buffer.from(''), get: () => undefined },
      runningJobs: () => runs,
    })
    let done = false
    void server.done.then(() => (done = true))
    const isDone = async (): Promise<boolean> => (await wait(50), done)
    return { jobs, busy, port: server.port, token: sessions.redeem(sessions.issueCode())!, isDone }
  }

  it('answers 401 with no proof, and with the token of a page alone', async () => {
    const { port, token, isDone } = await start()
    const body = { pid: process.pid }
    expect((await post(port, '/api/system/stop', body)).status).toBe(401)
    expect((await post(port, '/api/system/stop', body, { 'x-polyglots-session': token })).status).toBe(401)
    expect(await isDone()).toBe(false)
  })

  it('ends the server for a caller that proves itself and names it', async () => {
    const { port, isDone, jobs } = await start()
    const closing = vi.spyOn(jobs, 'closing')
    expect(await localCall(port, secret, 'POST', '/api/system/stop', { pid: process.pid })).toEqual({ stopping: true })
    expect(closing).toHaveBeenCalledTimes(1)
    expect(await isDone()).toBe(true)
  })

  // The one that was looked at can have ended since, and a new one started.
  it.each([[{ pid: process.pid + 1 }], [{ pid: String(process.pid) }], [{}], [undefined]])('answers 409 to %j, which does not name it', async (body) => {
    const { port, isDone } = await start()
    await expect(localCall(port, secret, 'POST', '/api/system/stop', body)).rejects.toMatchObject({ status: 409 })
    expect(await isDone()).toBe(false)
  })

  it('answers 409 while something else is under way, and stops once that has ended', async () => {
    const { port, isDone, busy } = await start()
    let end!: () => void
    const work = busy.while(() => new Promise<void>((resolve) => (end = resolve)))
    const stop = () => localCall(port, secret, 'POST', '/api/system/stop', { pid: process.pid })
    await expect(stop()).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Wait for it to end') as string })
    expect(await isDone()).toBe(false)
    end()
    await work
    expect(await stop()).toEqual({ stopping: true })
  })

  it('answers 409 while a run goes', async () => {
    const { port, isDone, jobs } = await start(1)
    const closing = vi.spyOn(jobs, 'closing')
    await expect(localCall(port, secret, 'POST', '/api/system/stop', { pid: process.pid })).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('run') as string,
    })
    expect(closing).not.toHaveBeenCalled()
    expect(await isDone()).toBe(false)
  })
})
