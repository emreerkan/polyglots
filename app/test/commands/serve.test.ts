import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { trackAgent } from '../../src/agent/children.js'
import { main, type CliDeps } from '../../src/cli.js'
import { findServer, probeServer, serve, type Probed, type RunningServer, type ServeDeps, type ServeFlags } from '../../src/commands/serve.js'
import { loadConfig, saveConfig } from '../../src/config.js'
import { configDir, dbFile, serveDir, serveFile, serveJobsDir, signInDir } from '../../src/paths.js'
import { createTemplate } from '../../src/reply/templates.js'
import { startWork } from '../../src/serve/api/setup-works.js'
import { createJobManager, type JobManager } from '../../src/serve/jobs.js'
import { ApiError } from '../../src/serve/router.js'
import type { Services } from '../../src/serve/services.js'
import { SERVE_PORT, startServe, type ServeHandle, type ServeOptions } from '../../src/serve/server.js'
import { createSessions, loadSecret, WrongServerError, type Sessions } from '../../src/serve/session.js'
import { openSignInPage, sweepSignInPages } from '../../src/serve/sign-in.js'
import { openDb, replaceGlossary } from '../../src/storage/index.js'
import { VERSION } from '../../src/version.js'
import { noServices, otherProgram, own, post, send, wait } from '../serve/helpers.js'
import { fakeServices } from '../serve/services.js'

const posix = process.platform !== 'win32'

/**
 * A port nothing listens on now. Somebody else can take it before the test
 * does, so this is only for the few that need the port to be free first. The
 * others have a server bound to port 0 and keep what it was given: onAnyPort.
 */
async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as { port: number }
  await new Promise((resolve) => probe.close(resolve))
  return port
}

const ours = (patch: Partial<RunningServer> = {}): RunningServer => ({ polyglots: true, version: VERSION, pid: 42, runs: 0, ...patch })

const inUse = () => Promise.reject(Object.assign(new Error('listen EADDRINUSE'), { code: 'EADDRINUSE' }))

const running: Array<{ stop(): void; ended: Promise<number> }> = []
const servers: ServeHandle[] = []
afterEach(async () => {
  for (const one of running.splice(0)) {
    one.stop()
    await one.ended
  }
  for (const server of servers.splice(0)) await server.close()
})

function harness(patch: Partial<ServeDeps> = {}) {
  const said = { out: [] as string[], err: [] as string[] }
  const opened: string[] = []
  const started: ServeOptions[] = []
  const calls: string[] = []
  const bodies: unknown[] = []
  let stop!: () => void
  const stopped = new Promise<void>((resolve) => (stop = resolve))
  const deps: ServeDeps = {
    probe: async () => 'free',
    start: async (opts) => {
      started.push(opts)
      // Ended at once unless a test wants the real one.
      return { url: `http://127.0.0.1:${opts.port}/`, port: opts.port!, done: Promise.resolve(), close: async () => {} }
    },
    openBrowser: async (address) => (opened.push(fileURLToPath(address)), true),
    out: (line) => void said.out.push(line),
    err: (line) => void said.err.push(line),
    call: async (_port, path, body) => {
      calls.push(path)
      bodies.push(body)
      return { code: 'the-code' }
    },
    untilStopped: () => stopped,
    stopWaitMs: 300,
    ...patch,
  }
  const run = (flags: ServeFlags = {}): Promise<number> => serve({ port: 29118, ...flags }, deps)
  /** Starts one that keeps going, and is stopped after the test. */
  const keep = (flags: ServeFlags): Promise<number> => {
    const ended = run(flags)
    running.push({ stop, ended })
    return ended
  }
  return { deps, said, bodies, all: () => [...said.out, ...said.err].join('\n'), opened, started, calls, run, keep, stop }
}

/** The real probe, server and calls, on a port of its own. */
const real = (patch: Partial<ServeDeps> = {}) => {
  const h = harness({ probe: probeServer, start: startServe, stopWaitMs: 5000, ...patch })
  if (patch.call === undefined) delete h.deps.call
  return h
}

/** A real server started by the command, on a port that the system chooses, and stopped after the test. */
async function onAnyPort(flags: ServeFlags = {}, patch: Partial<ServeDeps> = {}) {
  let up!: (port: number) => void
  const bound = new Promise<number>((resolve) => (up = resolve))
  const h = real({
    // Nobody can be on port 0, and a look at it finds an error.
    probe: async () => 'free',
    ...patch,
    start: async (opts) => {
      const server = await (patch.start ?? startServe)(opts)
      up(server.port)
      return server
    },
  })
  const ended = h.keep({ ...flags, port: 0 })
  const port = await Promise.race([bound, ended.then((code) => Promise.reject(new Error(`serve ended with ${code}: ${h.all()}`)))])
  return { h, ended, port }
}

const listening = async (port: number): Promise<void> => {
  await vi.waitFor(async () => expect(await probeServer(port)).toMatchObject({ polyglots: true }), { timeout: 5000 })
}

const codeIn = (file: string): string => /\/auth\?code=([\w-]+)/.exec(readFileSync(file, 'utf8'))![1]!

describe('serve, with the port free', () => {
  it('starts on the fixed port, says where, and closes when the server is done', async () => {
    const close = vi.fn(async () => {})
    const h = harness({ start: async (opts) => ({ url: 'http://127.0.0.1:29118/', port: opts.port!, done: Promise.resolve(), close }) })
    expect(await serve({}, h.deps)).toBe(0)
    expect(h.said.out[0]).toContain('http://127.0.0.1:29118/')
    expect(h.opened).toEqual([])
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('passes the port and the idle wait on', async () => {
    const h = harness()
    await h.run()
    await h.run({ port: 30000, idleStop: false })
    expect(h.started.map(({ port, idleMs }) => [port, idleMs])).toEqual([[SERVE_PORT, undefined], [30000, false]])
  })

  it('makes one token for each start of the server', async () => {
    const h = harness()
    await h.run()
    await h.run()
    const token = (sessions: Sessions) => sessions.redeem(sessions.issueCode())!
    const [first, second] = h.started.map((opts) => opts.sessions)
    expect(token(first!)).toBe(token(first!))
    expect(second!.valid(token(first!))).toBe(false)
  })

  it('does not hide a server that cannot start for another reason', async () => {
    const h = harness({ start: () => Promise.reject(Object.assign(new Error('listen EACCES'), { code: 'EACCES' })) })
    await expect(h.run()).rejects.toThrow('EACCES')
  })
})

describe('serve, with the port held', () => {
  it('uses a server of the same version, once it has proved itself', async () => {
    const h = harness({ probe: async () => ours() })
    expect(await h.run()).toBe(0)
    expect(h.calls).toEqual(['/api/session/code'])
    expect(h.started).toEqual([])
    expect(h.said.out.join()).toContain('http://127.0.0.1:29118/')
    expect(h.opened).toEqual([])
    expect(await h.run({ open: true })).toBe(0)
    expect(h.opened).toHaveLength(1)
    expect(codeIn(h.opened[0]!)).toBe('the-code')
  })

  it('stops a server of another version with no run, waits for the port, and starts', async () => {
    const answers = [ours({ version: '0.9.0' }), ours({ version: '0.9.0' }), 'other', 'free', 'free'] as const
    let asked = 0
    const h = harness({ probe: async () => answers[asked++]! })
    expect(await h.run()).toBe(0)
    expect(h.calls).toEqual(['/api/system/stop'])
    expect(asked).toBe(5)
    expect(h.bodies).toEqual([{ pid: 42, version: VERSION }])
    expect(h.started).toHaveLength(1)
  })

  it('uses a server of another version while it has a run, and says when the update takes effect', async () => {
    const calls: Array<[string, unknown]> = []
    const h = harness({
      probe: async () => ours({ version: '0.9.0', runs: 1 }),
      call: async (_port, path, body) => {
        calls.push([path, body])
        if (path === '/api/system/stop') throw new ApiError(409, 'A run is going.')
        return { code: 'c' }
      },
    })
    expect(await h.run({ open: true })).toBe(0)
    // Asked although a run is known of: by this it learns which version waits,
    // and tells its pages.
    expect(calls).toEqual([['/api/system/stop', { pid: 42, version: VERSION }], ['/api/session/code', undefined]])
    expect(h.started).toEqual([])
    expect(h.opened).toHaveLength(1)
    expect(h.said.out.join('\n')).toMatch(/0\.9\.0[^]*when that ends/)
  })

  it('does the same when a run started after it looked', async () => {
    const calls: string[] = []
    const h = harness({
      probe: async () => ours({ version: '0.9.0' }),
      call: async (_port, path) => {
        calls.push(path)
        if (path === '/api/system/stop') throw new ApiError(409, 'A run is going.')
        return { code: 'c' }
      },
    })
    expect(await h.run()).toBe(0)
    expect(calls).toEqual(['/api/system/stop', '/api/session/code'])
    expect(h.said.out.join('\n')).toContain('when that ends')
  })

  // Refused because it is not the one that was looked at, not for a run.
  it('looks again when another server has taken the place of the old one', async () => {
    const answers = [ours({ version: '0.9.0' }), ours({ pid: 43 }), ours({ pid: 43 })]
    let asked = 0
    const h = harness({
      probe: async () => answers[asked++]!,
      call: async (_port, path) => {
        if (path === '/api/system/stop') throw new ApiError(409, 'Another one.')
        return { code: 'c' }
      },
    })
    expect(await h.run()).toBe(0)
    expect(h.said.out).toEqual(['The web interface already runs at http://127.0.0.1:29118/.'])
  })

  // A server cut off when the secret was replaced can only be ended by hand,
  // and that would end what it is doing.
  it('names the process of a server that cannot prove itself, as its own word, and warns of a run', async () => {
    for (const flags of [{}, { stop: true }]) {
      const h = harness({ probe: async () => ours({ pid: 4711, runs: 1 }), call: () => Promise.reject(new WrongServerError(29118)) })
      expect(await h.run(flags)).toBe(1)
      expect(h.said.err.join('\n')).toMatch(/says[^]*4711[^]*could not prove[^]*may have a run going/)
    }
  })

  it('takes only a lost connection for a server that has gone, and reports anything else with its cause', async () => {
    const lost = harness({
      probe: (() => {
        const answers: Probed[] = [ours(), 'free']
        return async () => answers.shift()!
      })(),
      call: () => Promise.reject(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })),
    })
    expect(await lost.run()).toBe(0)
    expect(lost.started).toHaveLength(1)

    const cause = new Error('no answer in 10 seconds')
    for (const flags of [{}, { stop: true }]) {
      const h = harness({ probe: async () => ours(), call: () => Promise.reject(cause) })
      await expect(h.run(flags)).rejects.toMatchObject({ message: expect.stringMatching(/29118.*no answer in 10 seconds/) as string, cause })
    }
  })

  it('gives up on a server that agreed to stop and did not', async () => {
    const h = harness({ probe: async () => ours({ version: '0.9.0' }) })
    expect(await h.run()).toBe(1)
    expect(h.said.err.join()).toContain('29118')
    expect(h.started).toEqual([])
  })

  it.each<[string, Partial<ServeDeps>]>([
    ['answers as something else', { probe: async () => 'other' }],
    ['says it is polyglots and cannot prove it', { probe: async () => ours(), call: () => Promise.reject(new WrongServerError(29118)) }],
    [
      'says it is an older polyglots and cannot prove it',
      { probe: async () => ours({ version: '0.9.0' }), call: () => Promise.reject(new WrongServerError(29118)) },
    ],
  ])('refuses a program that %s, naming the port and --port', async (_, patch) => {
    for (const flags of [{ open: true }, { stop: true }]) {
      const h = harness(patch)
      expect(await h.run(flags)).toBe(1)
      expect(h.said.err.join('\n')).toMatch(/29118[^]*--port/)
      expect([h.started, h.opened, h.said.out]).toEqual([[], [], []])
    }
  })

  it('says what is wrong when this person\'s secret cannot be read', async () => {
    writeFileSync(configDir(), 'not a folder')
    const h = real({ probe: async () => ours() })
    await expect(h.run()).rejects.toThrow(configDir())
    await expect(h.run({ stop: true })).rejects.toThrow(configDir())
  })

  it('looks again when the port is lost between the look and the start, and does not go on for ever', async () => {
    const answers: Probed[] = ['free', ours()]
    let asked = 0
    const h = harness({ probe: async () => answers[asked++]!, start: inUse })
    expect(await h.run({ open: true })).toBe(0)
    expect(h.opened).toHaveLength(1)

    const never = harness({ start: inUse })
    expect(await never.run()).toBe(1)
    expect(never.said.err.join()).toContain('29118')
  })
})

describe('another build of the same version', () => {
  it('makes way when it is the older one, and is told which one comes', async () => {
    for (const theirs of [{ built: 1 }, {}]) {
      const answers: Probed[] = [ours(theirs), 'free', 'free']
      const h = harness({ probe: async () => answers.shift()!, build: { version: VERSION, commits: 7, built: 2 } })
      expect(await h.run()).toBe(0)
      expect(h.calls).toEqual(['/api/system/stop'])
      expect(h.bodies[0]).toMatchObject({ version: VERSION, commits: 7, built: 2 })
      expect(h.started).toHaveLength(1)
    }
  })

  it('is used when it is this one or a later one', async () => {
    for (const built of [2, 3]) {
      const h = harness({ probe: async () => ours({ built }), build: { version: VERSION, built: 2 } })
      expect(await h.run()).toBe(0)
      expect(h.calls).toEqual(['/api/session/code'])
    }
  })

  it('says so when that one has a run going', async () => {
    const h = harness({
      probe: async () => ours({ built: 1, runs: 1 }),
      build: { version: VERSION, built: 2 },
      call: async (_port, path) => {
        if (path === '/api/system/stop') throw new ApiError(409, 'A run.')
        return { code: 'the-code' }
      },
    })
    expect(await h.run()).toBe(0)
    expect(h.all()).toContain('an older build')
  })
})

describe('the version that an update has put in its place', () => {
  it('is started on the same port in a process of its own, and as this one was', async () => {
    const starts: string[][] = []
    for (const flags of [{}, { idleStop: false }]) {
      const h = harness({ startApart: async (args) => (starts.push(args), { code: 0, said: '' }) })
      expect(await h.run(flags)).toBe(0)
      await h.started[0]!.services.startInstalled()
    }
    expect(starts).toEqual([['--port', '29118'], ['--port', '29118', '--no-idle-stop']])
  })

  it('is what a terminal is told of when it has taken over, and not how to open the old one', async () => {
    const h: ReturnType<typeof harness> = harness({
      startApart: () => new Promise(() => {}),
      start: async (opts) => {
        void opts.services.startInstalled()
        return { url: 'http://127.0.0.1:29118/', port: 29118, done: Promise.resolve(), close: async () => {} }
      },
    })
    expect(await h.run()).toBe(0)
    expect(h.said.out.at(-1)).toContain('polyglots serve --stop')
    expect(h.all()).not.toContain('Open it again')
  })
})

describe('serve --background', () => {
  const apart = (code: number | undefined, said = '') => {
    const starts: string[][] = []
    const startApart: NonNullable<ServeDeps['startApart']> = (args) => {
      starts.push(args)
      return code === undefined ? new Promise(() => {}) : Promise.resolve({ code, said })
    }
    return { starts, startApart }
  }

  it('has a process of its own run the server, opens the page once that answers, and ends', async () => {
    const { starts, startApart } = apart(undefined)
    const answers: Probed[] = ['free', 'free', 'free', ours()]
    const h = harness({ probe: async () => answers.shift()!, startApart })
    expect(await h.run({ open: true, background: true })).toBe(0)
    expect(starts).toEqual([['--port', '29118']])
    expect(h.started).toEqual([])
    expect(h.opened).toHaveLength(1)
    expect(h.said.out[0]).toBe('The web interface runs at http://127.0.0.1:29118/.')
  })

  it('passes on that it is to keep running', async () => {
    const { starts, startApart } = apart(undefined)
    const answers: Probed[] = ['free', ours()]
    await harness({ probe: async () => answers.shift()!, startApart }).run({ background: true, idleStop: false })
    expect(starts).toEqual([['--port', '29118', '--no-idle-stop']])
  })

  it('uses the server that runs already, as without it', async () => {
    const { starts, startApart } = apart(undefined)
    const h = harness({ probe: async () => ours(), startApart })
    expect(await h.run({ open: true, background: true })).toBe(0)
    expect(starts).toEqual([])
    expect(h.opened).toHaveLength(1)
  })

  // Nobody sees the process, so what it said would be lost.
  it('says what the server said when it could not start', async () => {
    const h = harness({ startApart: apart(1, 'the disk is full').startApart })
    expect(await h.run({ open: true, background: true })).toBe(1)
    expect(h.said.err.join()).toContain('the disk is full')
    expect(h.opened).toEqual([])
  })

  it('looks again when that one ended because another was there first', async () => {
    const answers: Probed[] = ['free', 'free', ours({ pid: 43 })]
    const h = harness({ probe: async () => answers.shift()!, startApart: apart(0).startApart })
    expect(await h.run({ background: true })).toBe(0)
    expect(h.calls).toEqual(['/api/session/code'])
  })

  it('gives up on one that does not answer', async () => {
    const h = harness({ startApart: apart(undefined).startApart, startWaitMs: 200 })
    expect(await h.run({ background: true })).toBe(1)
    expect(h.said.err.join()).toMatch(/did not start/)
  })

  it.skipIf(!posix)('does it for real, and the server stays when the command has ended', async () => {
    const port = await freePort()
    const h = real()
    // Of all the starts before.
    mkdirSync(serveDir(), { recursive: true })
    writeFileSync(join(serveDir(), 'server.log'), 'old line\n'.repeat(40_000), { mode: 0o600 })
    // Whatever fails below: nobody else knows of this process.
    onTestFinished(async () => void (await real().run({ port, stop: true })))
    expect(await h.run({ port, open: true, background: true }), h.all()).toBe(0)
    const found = await probeServer(port)
    expect(found).toMatchObject({ version: VERSION })
    expect((found as RunningServer).pid).not.toBe(process.pid)
    expect((await post(port, '/api/session', { code: codeIn(h.opened[0]!) })).status).toBe(200)
    // Its lines are kept, without the code that signs in.
    const log = readFileSync(join(serveDir(), 'server.log'), 'utf8')
    expect(log).toContain(`http://127.0.0.1:${port}/`)
    expect(log).not.toContain('code=')
    expect(log).not.toContain('old line')
    expect(statSync(join(serveDir(), 'server.log')).mode & 0o777).toBe(0o600)
    // Its end is heard here too, and finds no file any more.
    rmSync(join(serveDir(), 'server.log'))
    expect(await real().run({ port, stop: true })).toBe(0)
    await vi.waitFor(() => expect(() => process.kill((found as RunningServer).pid, 0)).toThrow(), { timeout: 5000 })
    await wait(100)
  }, 60_000)
})

describe('serve, with "Start polyglots when I sign in"', () => {
  const noted = () => {
    const asked: boolean[] = []
    return { asked, loginItem: { reconcile: async (isWanted: boolean) => (asked.push(isWanted), isWanted) } }
  }

  it('has the login item agree with the setting at the start, and stays without a page while it is on', async () => {
    const { asked, loginItem } = noted()
    const h = harness({ loginItem })
    await h.run()
    expect(h.started[0]!.staysUp!()).toBe(false)
    saveConfig({ startAtSignIn: true })
    // As it is switched while the server runs.
    expect(h.started[0]!.staysUp!()).toBe(true)
    await h.run()
    expect(asked).toEqual([false, true])
  })

  it('takes the setting back when the person has deleted the item, and tells the pages', async () => {
    saveConfig({ startAtSignIn: true })
    const h = harness({ loginItem: { reconcile: async () => false } })
    const told: string[] = []
    const { start } = h.deps
    h.deps.start = (opts) => (opts.services.changes.subscribe((what) => told.push(what)), start(opts))
    await h.run()
    await vi.waitFor(() => expect(told).toContain('settings'))
    expect(loadConfig().startAtSignIn).toBe(false)
  })

  it('leaves the item as it is while the settings cannot be read', async () => {
    mkdirSync(configDir(), { recursive: true })
    writeFileSync(join(configDir(), 'config.json'), '{')
    const { asked, loginItem } = noted()
    const h = harness({ loginItem })
    expect(await h.run()).toBe(0)
    expect(asked).toEqual([])
    expect(h.started[0]!.staysUp!()).toBe(false)
  })

  it('starts all the same when the item cannot be written, and says so', async () => {
    const h = harness({ loginItem: { reconcile: () => Promise.reject(new Error('no folder for it')) } })
    expect(await h.run()).toBe(0)
    await vi.waitFor(() => expect(h.said.err.join()).toContain('no folder for it'))
  })

  it('looks for the programs of the person before it starts', async () => {
    const order: string[] = []
    const h = harness({ readPath: async () => void order.push('path') })
    const { start } = h.deps
    h.deps.start = (opts) => (order.push('start'), start(opts))
    await h.run()
    expect(order).toEqual(['path', 'start'])
  })
})

describe('serve --stop', () => {
  it('stops the running server and waits until it is gone', async () => {
    const answers = [ours(), ours(), 'free'] as const
    let asked = 0
    const h = harness({ probe: async () => answers[asked++]! })
    expect(await h.run({ stop: true })).toBe(0)
    expect(h.calls).toEqual(['/api/system/stop'])
    expect(asked).toBe(3)
    expect(h.bodies).toEqual([{ pid: 42 }])
  })

  it('has nothing to do when none runs', async () => {
    const h = harness()
    expect(await h.run({ stop: true })).toBe(0)
    expect(h.calls).toEqual([])
    expect(h.said.out.join()).toContain('not running')
  })

  it('refuses while a run goes, in the words of the server', async () => {
    const h = harness({ probe: async () => ours({ runs: 1 }), call: () => Promise.reject(new ApiError(409, 'A run is going.')) })
    expect(await h.run({ stop: true })).toBe(1)
    expect(h.said.err).toEqual(['A run is going.'])
  })
})

describe('serve, for real', () => {
  it('starts, signs a page in, lets a second one use it, and stops when asked', async () => {
    const { h: first, ended, port } = await onAnyPort({ open: true })
    await vi.waitFor(() => expect(first.opened).toHaveLength(1))
    const signIn = async (file: string): Promise<string> => {
      const res = await post(port, '/api/session', { code: codeIn(file) })
      expect(res.status).toBe(200)
      return (JSON.parse(res.body) as { token: string }).token
    }
    const token = await signIn(first.opened[0]!)

    const second = real()
    expect(await second.run({ port, open: true })).toBe(0)
    expect(await signIn(second.opened[0]!)).toBe(token)
    // A page left without a token asks the server itself.
    expect((await post(port, '/api/session/request', { request: 'A'.repeat(43) })).body).toContain('"opened":true')
    expect(await signIn(first.opened[1]!)).toBe(token)

    expect((await send(port, '/')).body).toContain('<div id="root">')

    const third = real()
    expect(await third.run({ port, stop: true })).toBe(0)
    expect(await ended).toBe(0)
    expect(await probeServer(port)).toBe('free')
    expect(readdirSync(signInDir())).toEqual([])
    for (const code of [...first.opened, ...second.opened].map((file) => basename(file))) expect(code).toMatch(/^sign-in-\d+-\w+\.html$/)
  })

  it('tells the pages that it stops before it lets go of them', async () => {
    const { h, ended, port } = await onAnyPort({ open: true })
    await vi.waitFor(() => expect(h.opened).toHaveLength(1))
    const { token } = JSON.parse((await post(port, '/api/session', { code: codeIn(h.opened[0]!) })).body) as { token: string }
    let said = ''
    const closed = new Promise<void>((resolve) => {
      request({ host: '127.0.0.1', port, path: '/api/events', headers: { 'x-polyglots-session': token }, agent: false }, (res) => {
        res.setEncoding('utf8').on('data', (chunk: string) => {
          said += chunk
          if (said === ': polyglots\n\n') h.stop()
        })
        res.on('error', () => {}).on('close', () => resolve())
      }).end()
    })
    await closed
    expect(await ended).toBe(0)
    expect(said).toContain('data: {"stopping":true}\n\n')
  })

  it('ends with itself what it does in processes of its own, one that hangs too', async () => {
    let services!: Services
    const start: ServeDeps['start'] = async (opts) => {
      services = opts.services
      return startServe(opts)
    }
    const { h, ended } = await onAnyPort({}, { start })
    const hung = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); console.log('up'); setInterval(() => {}, 1000)"], { stdio: ['ignore', 'pipe', 'ignore'] })
    try {
      await once(hung.stdout, 'data')
      trackAgent(hung)
      const wasStopped = vi.fn()
      startWork(services, 'memory', { locale: 'tr', from: 'file' }, (_say, signal) => new Promise((_done, fail) => signal.addEventListener('abort', () => (wasStopped(), fail(new Error('ended'))))))
      const gone = once(hung, 'exit')
      h.stop()
      expect(await ended).toBe(0)
      expect((await gone)[1]).toBe('SIGKILL')
      expect(wasStopped).toHaveBeenCalledTimes(1)
      // It was no failure.
      expect(h.said.err).toEqual([])
    } finally {
      hung.kill('SIGKILL')
    }
  })

  it('has the loser of two started at once use the server of the winner', async () => {
    const port = await freePort()
    // Both have looked and found the port free before either starts.
    let looked = 0
    let both!: () => void
    const ready = new Promise<void>((resolve) => (both = resolve))
    const probe: ServeDeps['probe'] = async (at) => {
      const found = await probeServer(at)
      if (++looked === 2) both()
      await ready
      return found
    }
    const [a, b] = [real({ probe }), real({ probe })]
    const ends = [a.keep({ port, open: true }), b.keep({ port, open: true })]
    const loser = await Promise.race(ends.map((end, i) => end.then((code) => [i, code] as const)))
    expect(loser[1]).toBe(0)
    await vi.waitFor(() => expect([a.opened.length, b.opened.length]).toEqual([1, 1]))
    for (const h of [a, b]) expect((await post(port, '/api/session', { code: codeIn(h.opened[0]!) })).status).toBe(200)
    expect([...a.said.err, ...b.said.err]).toEqual([])
  })

  it('takes over from an older version, and leaves one with a run alone', async () => {
    const { routes } = await import('../../src/serve/api/index.js')
    let runs = 1
    const old = await startServe({
      port: 0,
      routes,
      services: fakeServices(),
      assets: { index: Buffer.from('old'), get: () => undefined },
      sessions: createSessions(loadSecret()),
      version: '0.9.0',
      runningJobs: () => runs,
    })
    const { port } = old
    servers.push(old)
    void old.done.then(() => old.close())

    const stop = real()
    expect(await stop.run({ port, stop: true })).toBe(1)
    expect(stop.said.err.join()).toMatch(/run/)
    const use = real()
    expect(await use.run({ port })).toBe(0)
    expect(await probeServer(port)).toMatchObject({ version: '0.9.0' })

    runs = 0
    const take = real()
    void take.keep({ port })
    await vi.waitFor(async () => expect(await probeServer(port)).toMatchObject({ version: VERSION }), { timeout: 5000 })
  })

  it('refuses a server that has another secret, as of another user, without giving it anything', async () => {
    const other = await startServe({
      port: 0,
      routes: [],
      services: noServices,
      assets: { index: Buffer.from(''), get: () => undefined },
      sessions: createSessions(Buffer.alloc(32, 9)),
    })
    servers.push(other)
    const h = real()
    expect(await h.run({ port: other.port, open: true })).toBe(1)
    expect(h.opened).toEqual([])
    expect(h.said.err.join('\n')).toContain('--port')
  })
})

// The routes, the jobs and the server together, as the command starts them.
describe('serve, with runs', () => {
  const launch = { command: process.execPath, args: ['--import', import.meta.resolve('tsx'), resolve('test/fixtures/serve/job-child.ts')] }
  const others: JobManager[] = []
  afterEach(() => {
    for (const jobs of others.splice(0)) {
      for (const { pid, endedAt } of jobs.list()) if (endedAt === undefined && pid !== process.pid) process.kill(pid, 'SIGKILL')
      jobs.close()
    }
  })

  /** A server started by the command, and a page that is signed in to it. */
  async function started() {
    const { h, ended, port } = await onAnyPort({ open: true })
    await vi.waitFor(() => expect(h.opened).toHaveLength(1))
    const { token } = JSON.parse((await post(port, '/api/session', { code: codeIn(h.opened[0]!) })).body) as { token: string }
    const session = { 'x-polyglots-session': token }
    const get = async (path: string) => JSON.parse((await send(port, path, { headers: session })).body)
    return { port, h, ended, session, get }
  }

  it('counts a run that an earlier server left, refuses to stop while it goes, and leaves it when it is ended', async () => {
    const earlier = createJobManager({ dir: serveJobsDir(), launch })
    others.push(earlier)
    const { id } = earlier.start('review', ['idle'], 'a.po')
    await vi.waitFor(() => expect(earlier.events(id).map((e) => e.event.type)).toContain('ready'), { timeout: 5000 })

    const { port, h, ended, get } = await started()
    expect(await probeServer(port)).toMatchObject({ runs: 1 })
    expect(await get('/api/runs')).toEqual([expect.objectContaining({ id, state: 'running' })])
    const stop = real()
    expect(await stop.run({ port, stop: true })).toBe(1)
    expect(stop.said.err.join()).toContain('run going')

    h.stop()
    expect(await ended).toBe(0)
    expect(() => process.kill(earlier.list()[0]!.pid, 0)).not.toThrow()
  })

  it('starts no run once it has agreed to stop', async () => {
    let kept: ServeOptions | undefined
    let finish!: () => void
    const closed = new Promise<void>((resolve) => (finish = resolve))
    // Holds the end back, so that there is a time between the two.
    const start: ServeDeps['start'] = async (opts) => {
      kept = opts
      const server = await startServe(opts)
      return { ...server, done: server.done.then(() => closed) }
    }
    const { ended, port } = await onAnyPort({}, { start })
    const { localCall } = await import('../../src/serve/session.js')
    await localCall(port, loadSecret(), 'POST', '/api/system/stop', { pid: process.pid })
    expect(() => kept!.services.jobs.start('review', ['x'], 'x')).toThrow('stopping')
    finish()
    expect(await ended).toBe(0)
  })

  it('reviews a file from the upload to the result', async () => {
    const db = openDb(dbFile())
    replaceGlossary(db, 'tr', [{ locale: 'tr', sourceTerm: 'form', translation: 'form', partOfSpeech: 'noun' }])
    db.close()
    saveConfig({ defaultLocale: 'tr' })
    createTemplate('tr', 'approved')
    const { port, h, session, get } = await started()

    const upload = await send(port, '/api/files?name=sample.po', {
      method: 'POST',
      headers: { ...own(port), ...session, 'content-type': 'application/octet-stream' },
      // The placeholder is lost in the translation, which the rules find.
      body: 'msgid ""\nmsgstr ""\n"Language: tr\\n"\n"Content-Type: text/plain; charset=UTF-8\\n"\n"Plural-Forms: nplurals=2; plural=(n > 1);\\n"\n\nmsgid "Delete %s"\nmsgstr "Sil"\n',
    })
    const { id: fileId } = JSON.parse(upload.body) as { id: string }
    const run = JSON.parse((await post(port, '/api/runs', { kind: 'review', fileId, noAi: true }, session)).body) as { id: string }
    expect(await probeServer(port)).toMatchObject({ runs: 1 })
    await vi.waitFor(async () => expect((await get(`/api/runs/${run.id}`)).job.state).toBe('done'), { timeout: 15_000, interval: 100 })

    const { events } = await get(`/api/runs/${run.id}`)
    const { summary } = events.find((e: { event: { type: string } }) => e.event.type === 'done').event
    expect(await get(`/api/runs/${run.id}/reply`)).toMatchObject({ template: 'approved', reply: expect.stringContaining('Hello @{username}') })
    expect(summary.problemsFile).toMatch(/sample-problems\.po$/)
    const [file] = await get(`/api/runs/${run.id}/files`)
    expect(file.name).toBe('sample-problems.po')
    expect((await send(port, `/api/files/${file.id}`, { headers: session })).body).toBe(readFileSync(summary.problemsFile, 'utf8'))
    expect(h.said.err).toEqual([])
  })
})

// For doctor, which says of nothing that it runs before it has proved itself.
describe('findServer', () => {
  const record = (text: string): void => {
    mkdirSync(dirname(serveFile()), { recursive: true })
    writeFileSync(serveFile(), text)
  }
  const on = (ports: Record<number, Probed>) => async (port: number): Promise<Probed> => ports[port] ?? 'free'
  const proves = async () => ({ code: 'x' })
  const cannot = (port: number) => Promise.reject(new WrongServerError(port))

  it('looks on the usual port, and finds none', async () => {
    const probe = vi.fn(on({}))
    expect(await findServer({ probe, call: proves })).toEqual({ state: 'stopped' })
    expect(probe.mock.calls).toEqual([[SERVE_PORT]])
  })

  it('says what a server says of itself once it has proved itself', async () => {
    const calls: Array<[number, string]> = []
    const call = async (port: number, path: string) => void calls.push([port, path])
    expect(await findServer({ probe: on({ [SERVE_PORT]: ours({ runs: 2 }) }), call })).toEqual({ state: 'running', port: SERVE_PORT, version: VERSION, pid: 42, runs: 2 })
    expect(calls).toEqual([[SERVE_PORT, '/api/session/code']])
  })

  it('does not believe one that cannot, nor another program', async () => {
    expect(await findServer({ probe: on({ [SERVE_PORT]: ours() }), call: cannot })).toEqual({ state: 'port-taken', port: SERVE_PORT })
    expect(await findServer({ probe: on({ [SERVE_PORT]: 'other' }), call: proves })).toEqual({ state: 'port-taken', port: SERVE_PORT })
  })

  it('finds one on the port that was written down', async () => {
    record(JSON.stringify({ port: 30000, pid: 42, version: VERSION }))
    expect(await findServer({ probe: on({ 30000: ours(), [SERVE_PORT]: 'other' }), call: proves })).toMatchObject({ state: 'running', port: 30000 })
  })

  // A server that was killed leaves its file, and the port to anybody.
  it('says that one starts at sign-in, whether it runs or not', async () => {
    const loginItem = { isOn: () => true }
    expect(await findServer({ probe: async () => 'free', loginItem })).toEqual({ state: 'stopped', startsAtSignIn: true })
    expect(await findServer({ probe: async () => ours(), call: async () => ({}), loginItem })).toMatchObject({ state: 'running', startsAtSignIn: true })
    // Never throws, for whatever reason.
    expect(await findServer({ probe: async () => 'free', loginItem: { isOn: () => { throw new Error('no') } } })).toEqual({ state: 'stopped' })
  })

  it('goes on to the usual port when what was written down is old', async () => {
    record(JSON.stringify({ port: 30000, pid: 42, version: VERSION }))
    for (const old of ['free', 'other'] as const) {
      expect(await findServer({ probe: on({ 30000: old, [SERVE_PORT]: ours() }), call: proves })).toMatchObject({ state: 'running', port: SERVE_PORT })
      expect(await findServer({ probe: on({ 30000: old }), call: proves })).toEqual({ state: 'stopped' })
    }
    expect(await findServer({ probe: on({ 30000: ours() }), call: cannot })).toEqual({ state: 'port-taken', port: 30000 })
  })

  it.each(['', '{', 'null', '{"port":"30000"}', '{"port":0}', '{"port":70000}'])('takes %j for no port', async (text) => {
    record(text)
    const probe = vi.fn(on({}))
    expect(await findServer({ probe, call: proves })).toEqual({ state: 'stopped' })
    expect(probe.mock.calls).toEqual([[SERVE_PORT]])
  })

  it('takes one that left meanwhile for none, and says why when it cannot ask', async () => {
    const probe = on({ [SERVE_PORT]: ours() })
    const gone = Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })
    expect(await findServer({ probe, call: () => Promise.reject(gone) })).toEqual({ state: 'stopped' })
    expect(await findServer({ probe, call: () => Promise.reject(new Error('no answer')) })).toEqual({
      state: 'unknown',
      problem: `Could not ask the web interface on port ${SERVE_PORT}: no answer`,
    })
  })

  it('finds a real one by its file, and not one with another secret', async () => {
    const start = (secret: Buffer) => startServe({ port: 0, routes: [], services: noServices, assets: { index: Buffer.from(''), get: () => undefined }, sessions: createSessions(secret) })
    // The usual port is not looked at: something of the developer's may be there.
    const probe: ServeDeps['probe'] = async (port) => (port === SERVE_PORT ? 'free' : probeServer(port))
    const mine = await start(loadSecret())
    servers.push(mine)
    expect(await findServer({ probe })).toEqual({ state: 'running', port: mine.port, version: VERSION, pid: process.pid, runs: 0 })
    const theirs = await start(Buffer.alloc(32, 9))
    servers.push(theirs)
    expect(await findServer({ probe })).toEqual({ state: 'port-taken', port: theirs.port })
  })
})

describe('serve, while a server on the port closes', () => {
  it('replaces an idle older one, however many commands ask at once', async () => {
    const { routes } = await import('../../src/serve/api/index.js')
    for (let round = 0; round < 40; round++) {
      const old = await startServe({
        port: 0,
        routes,
        services: fakeServices(),
        assets: { index: Buffer.from('old'), get: () => undefined },
        sessions: createSessions(loadSecret()),
        version: '0.9.0',
      })
      const { port } = old
      void old.done.then(() => old.close())
      // They are all in this process and so have one pid, by which a command
      // tells the old server from the next.
      const probe: ServeDeps['probe'] = async (at) => {
        const found = await probeServer(at)
        return typeof found === 'object' && found.version === VERSION ? { ...found, pid: -1 } : found
      }
      const all = [real({ probe }), real({ probe }), real({ probe })]
      const ends = all.map(async (h, i) => {
        await wait(i * (round % 7))
        return h.run({ port })
      })
      // The two that lose are done by themselves; the winner stays.
      const codes: number[] = []
      for (const end of ends) void end.then((code) => codes.push(code), () => codes.push(-1))
      await vi.waitFor(() => expect(codes).toHaveLength(2), { timeout: 10_000, interval: 5 })
      expect([round, codes, all.flatMap((h) => h.said.err)]).toEqual([round, [0, 0], []])
      expect(await probeServer(port)).toMatchObject({ version: VERSION })
      for (const h of all) h.stop()
      await Promise.all(ends)
    }
  })
})

describe('probe', () => {
  const health = (body: string, status = 200) => otherProgram((_req, res) => void res.writeHead(status).end(body))

  it('says free when nothing answers', async () => {
    expect(await probeServer(await freePort())).toBe('free')
  })

  // As a server that is closing does with every connection it has.
  it('looks again when the connection is dropped, and says other only if that goes on', async () => {
    let drops = 1
    let seen = 0
    const program = await otherProgram((req, res) => {
      seen++
      if (drops-- > 0) req.socket.resetAndDestroy()
      else res.end(JSON.stringify(ours()))
    })
    try {
      expect(await probeServer(program.port)).toEqual(ours())
      expect(seen).toBe(2)
      drops = 100
      seen = 0
      expect(await probeServer(program.port)).toBe('other')
      expect(seen).toBe(3)
    } finally {
      await program.close()
    }
  })

  // A version is printed, so it may not hold what a terminal would obey.
  it.each([
    ['a page', '<html>', 200],
    ['a 404', JSON.stringify(ours()), 404],
    ['null', 'null', 200],
    ['a version that is not one', JSON.stringify(ours({ version: '\u001b[2J1.0.0' })), 200],
    ['no count of runs', JSON.stringify({ ...ours(), runs: 'x' }), 200],
    ['too much', JSON.stringify({ ...ours(), more: 'x'.repeat(10_000) }), 200],
  ])('says other for %s', async (_, body, status) => {
    const program = await health(body, status)
    try {
      expect(await probeServer(program.port)).toBe('other')
    } finally {
      await program.close()
    }
  })

  it('says other for a program that does not speak HTTP', async () => {
    const program = createServer((socket) => void socket.on('error', () => {}).end('SSH-2.0-x\r\n'))
    await new Promise<void>((resolve) => program.listen(0, '127.0.0.1', resolve))
    try {
      expect(await probeServer((program.address() as { port: number }).port)).toBe('other')
    } finally {
      program.close()
    }
  })
})

// S-02: `ps` shows every user the arguments of the process that opens the
// browser, so what it is given may hold no code.
describe('the sign-in page', () => {
  it('is a file only its owner reads, and the opener is given its address and not the code', async () => {
    const h = harness({ probe: async () => ours() })
    await h.run({ open: true })
    const [file] = h.opened
    expect(h.opened).toHaveLength(1)
    expect(dirname(file!)).toBe(signInDir())
    expect(file).not.toContain('the-code')
    expect(readFileSync(file!, 'utf8')).toContain('content="0;url=http://127.0.0.1:29118/auth?code=the-code"')
    if (posix) expect(statSync(file!).mode & 0o777).toBe(0o600)
    expect(h.all()).not.toContain('the-code')
  })

  // The opener can say yes and the browser still show nothing, so the path is
  // told in every case. It holds no code, and only its owner can read the file.
  it.each([
    ['a browser opens', async () => true],
    ['no browser opens', async () => false],
    ['the opener fails', () => Promise.reject(new Error('no opener'))],
  ])('stays when %s, and its path is printed without the code', async (_, openBrowser) => {
    const h = harness({ probe: async () => ours(), openBrowser })
    expect(await h.run({ open: true })).toBe(0)
    const [name] = readdirSync(signInDir())
    const file = join(signInDir(), name!)
    expect(codeIn(file)).toBe('the-code')
    expect(h.said.out.filter((line) => line === `If no page opens, open ${file} in your browser.`)).toHaveLength(1)
    expect(h.all()).not.toMatch(/the-code|auth\?/)
  })

  // Snap and Flatpak browsers cannot read a hidden folder of the home folder.
  describe('its folder', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    const env: Record<string, string | undefined> = {}
    // The suite's setup makes the two homes one folder. Here they are two, so
    // that a page in the wrong one shows.
    let home: string
    let override: string
    beforeEach(() => {
      Object.assign(env, { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, POLYGLOTS_HOME: process.env.POLYGLOTS_HOME })
      home = join(process.env.POLYGLOTS_HOME!, 'person')
      override = join(process.env.POLYGLOTS_HOME!, 'override')
      mkdirSync(home)
      process.env.HOME = process.env.USERPROFILE = home
    })
    afterEach(() => {
      Object.defineProperty(process, 'platform', platform)
      for (const name of ['HOME', 'USERPROFILE', 'POLYGLOTS_HOME']) {
        if (env[name] === undefined) delete process.env[name]
        else process.env[name] = env[name]
      }
    })

    async function folderOn(name: NodeJS.Platform): Promise<string> {
      Object.defineProperty(process, 'platform', { ...platform, value: name })
      const h = harness({ probe: async () => ours() })
      await h.run({ open: true })
      // The sweep looks where the page was written.
      sweepSignInPages(29118)()
      expect(existsSync(h.opened[0]!)).toBe(false)
      return dirname(h.opened[0]!)
    }

    it('is one that is not hidden on Linux, and the data folder elsewhere', async () => {
      delete process.env.POLYGLOTS_HOME
      expect(await folderOn('linux')).toBe(join(home, 'polyglots', 'sign-in'))
      for (const name of ['darwin', 'win32'] as const) expect(await folderOn(name)).toBe(join(serveDir(), 'sign-in'))
    })

    it('is inside POLYGLOTS_HOME when that is set, and nothing goes to the home folder', async () => {
      process.env.POLYGLOTS_HOME = override
      expect(await folderOn('linux')).toBe(join(override, 'polyglots', 'sign-in'))
      for (const name of ['darwin', 'win32'] as const) expect(await folderOn(name)).toBe(join(override, 'data', 'serve', 'sign-in'))
      expect(readdirSync(home)).toEqual([])
    })
  })

  it('prints no code when the server cannot open a page that asked for a sign-in', async () => {
    const seen: string[] = []
    const asked: unknown[] = []
    const openBrowser = async (address: string, opts?: unknown): Promise<boolean> => {
      asked.push(opts)
      seen.push(codeIn(fileURLToPath(address)))
      return false
    }
    const { h, port } = await onAnyPort({}, { openBrowser })
    const chrome = { 'sec-ch-ua': '"Google Chrome";v="149"' }
    expect((await post(port, '/api/session/request', { request: 'A'.repeat(43) }, chrome)).body).toContain('"opened":false')
    expect(asked).toEqual([{ browser: 'chrome' }])
    expect(h.said.err).toHaveLength(1)
    expect(h.said.out.join('\n')).toContain('If no page opens, open ')
    expect(seen).toHaveLength(1)
    expect(h.all()).not.toContain(seen[0])
  })

  it('goes after 60 seconds, one that another process wrote included, and at the close', async () => {
    const write = async (port: number): Promise<string> => {
      let written = ''
      await openSignInPage(`http://127.0.0.1:${port}/auth?code=x`, async (address) => ((written = fileURLToPath(address)), true))
      return written
    }
    const leftover = await write(29118)
    const elsewhere = await write(30000)
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    try {
      const stop = sweepSignInPages(29118)
      // From a server on this port that was killed.
      expect(existsSync(leftover)).toBe(false)
      const file = await write(29118)
      vi.advanceTimersByTime(59_000)
      expect(existsSync(file)).toBe(true)
      vi.advanceTimersByTime(17_000)
      expect(existsSync(file)).toBe(false)
      const last = await write(29118)
      stop()
      expect(existsSync(last)).toBe(false)
      // That server is alive, and its browser may be about to read it.
      expect(existsSync(elsewhere)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves every other file in the folder alone', () => {
    mkdirSync(join(signInDir(), 'jobs'), { recursive: true })
    // On Linux the folder is the person's own, with files of any name.
    for (const name of ['notes.html', 'sign-in-29118-notes.html']) {
      writeFileSync(join(signInDir(), name), '')
      utimesSync(join(signInDir(), name), 0, 0)
    }
    sweepSignInPages(29118)()
    expect(readdirSync(signInDir()).sort()).toEqual(['jobs', 'notes.html', 'sign-in-29118-notes.html'])
  })

  it('removes the others when one of them cannot be removed', () => {
    const [stuck, page] = ['0', 'f'].map((c) => join(signInDir(), `sign-in-29118-${c.repeat(16)}.html`))
    mkdirSync(stuck!, { recursive: true })
    writeFileSync(page!, '')
    sweepSignInPages(29118)()
    expect(existsSync(page!)).toBe(false)
  })
})

describe('the command line', () => {
  async function cli(argv: string[], deps: Omit<CliDeps, 'streams'> = {}) {
    const sink = () => ({ isTTY: false, text: '', write(chunk: string) { this.text += chunk; return true } })
    const [stdout, stderr] = [sink(), sink()]
    const code = await main(argv, { env: {}, ...deps, streams: { stdin: process.stdin, stdout, stderr } })
    return { code, out: stdout.text, err: stderr.text }
  }

  it('hands the flags over and exits with the code it is given', async () => {
    const seen: ServeFlags[] = []
    const fake: typeof serve = async (flags, deps) => {
      seen.push(flags)
      deps.out('one')
      deps.err('two')
      return 1
    }
    const r = await cli(['serve'], { serve: fake })
    expect([r.code, r.out, r.err]).toEqual([1, expect.stringContaining('one\n'), expect.stringContaining('two\n')])
    await cli(['serve', '--port', '30000', '--open', '--no-idle-stop'], { serve: fake })
    await cli(['serve', '--stop'], { serve: fake })
    await cli(['serve', '--open', '--background'], { serve: fake })
    expect(seen).toEqual([{ idleStop: true }, { port: 30000, open: true, idleStop: false }, { stop: true, idleStop: true }, { open: true, background: true, idleStop: true }])
  })

  // N-20: a browser leaves port 80 out of Host, so every request would be
  // refused, and the others below 1024 belong to the system.
  it.each(['80', '1023', '0', '65536', 'x', '-1', '3e4'])('refuses --port %s before anything starts', async (port) => {
    const fake = vi.fn(async () => 0)
    const r = await cli(['serve', `--port=${port}`], { serve: fake })
    expect(r.code).toBe(2)
    expect(r.err).toMatch(/--port[^]*1024[^]*65535/)
    expect(fake).not.toHaveBeenCalled()
  })

  it('takes the first and the last port there is', async () => {
    const fake = vi.fn(async () => 0)
    for (const port of ['1024', '65535']) expect((await cli(['serve', '--port', port], { serve: fake })).code).toBe(0)
  })
})

// So a run of this file leaves nothing that holds the port or the process.
it('stops listening for signals once it has ended', async () => {
  const before = process.listenerCount('SIGINT')
  const port = await freePort()
  const h = real()
  delete h.deps.untilStopped
  const ended = h.run({ port })
  await listening(port)
  expect(process.listenerCount('SIGINT')).toBe(before + 1)
  await wait(10)
  expect(await real().run({ port, stop: true })).toBe(0)
  await ended
  expect(process.listenerCount('SIGINT')).toBe(before)
})
