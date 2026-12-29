import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { killAgents, liveAgents } from '../../../src/agent/children.js'
import { saveConfig } from '../../../src/config.js'
import { visibleDir } from '../../../src/paths.js'
import { checkFile } from '../../../src/serve/check-file.js'
import { moveToFreeName } from '../../../src/serve/working-folder.js'
import * as ownProcess from '../../../src/serve/own-process.js'
import type { FileCheck, FileInfo } from '../../../src/serve/api-types.js'
import type { Services } from '../../../src/serve/services.js'
import { own, send, wait } from '../helpers.js'
import { fakeJobs, fakeServices, onMacOS, startApi, type Api, type FakeJobs } from '../services.js'

// The processes that were started, with nothing of theirs changed.
vi.mock('../../../src/serve/own-process.js', async (original) => {
  const real = await original<typeof ownProcess>()
  return { ...real, askOwnProcess: vi.fn(real.askOwnProcess) }
})
const started = vi.mocked(ownProcess.askOwnProcess)
const realAsk = started.getMockImplementation()!

const posix = process.platform !== 'win32'
const MiB = 1024 * 1024

let root: string
let folder: string
let api: Api
let errors: Error[]
let services: Services
const showInFolder = vi.fn(async (_folder: string, _file?: string) => true)

beforeEach(async () => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'polyglots-files-')))
  folder = join(root, 'R&D files')
  saveConfig({ fetchDir: folder })
  errors = []
  showInFolder.mockClear()
  started.mockClear()
  services = fakeServices({ showInFolder })
  api = await startApi(services, (err) => errors.push(err))
})
afterEach(async () => {
  await api.server.close()
  rmSync(root, { recursive: true, force: true })
})

const bytes = () => ({ ...api.headers, ...own(api.port), 'content-type': 'application/octet-stream' })
async function upload(name: string, body: string | Buffer = 'msgid ""\n') {
  const res = await send(api.port, `/api/files?name=${encodeURIComponent(name)}`, { method: 'POST', headers: bytes(), body })
  return { status: res.status, value: JSON.parse(res.body) as FileInfo & { message: string } }
}
const list = async (): Promise<FileInfo[]> => (await api.get('/api/files')).value as FileInfo[]
const inFolder = (): string[] => (existsSync(folder) ? readdirSync(folder).sort() : [])

describe('the check of a file', () => {
  const PO = 'msgid ""\nmsgstr "Language: tr\\n"\n\nmsgid "Cart"\nmsgstr "Sepet"\n\nmsgid "Order"\nmsgid_plural "Orders"\nmsgstr[0] ""\n\n#~ msgid "Old"\n#~ msgstr "Eski"\n'
  const BROKEN = `${PO}\nmsgid "a\nmsgstr b"\nxx yy\n`
  const large = (n: number) => PO + Array.from({ length: n }, (_, i) => `\nmsgid "Order ${i} was received"\nmsgstr "Sipariş ${i} alındı"\n`).join('')
  const ask = async (id: string) => (await api.get(`/api/files/${id}/strings`)).value as FileCheck
  /** Asks as the page does, until it is known. */
  const checked = async (id: string): Promise<FileCheck> => {
    for (;;) {
      const now = await ask(id)
      if (now.state !== 'checking') return now
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }

  it('reads it with the loader of a run, and counts what a run would', async () => {
    const { value: file } = await upload('a.po', PO)
    // Not in the list: a folder can have hundreds of files, and each would be read for it.
    expect(file).not.toHaveProperty('strings')
    expect(await checked(file.id)).toEqual({ state: 'ready', strings: 2 })
    // The parser makes one of two that are the same, where a count of lines has both.
    const { value: twice } = await upload('b.po', `${PO}\nmsgid "Cart"\nmsgstr "Araba"\n`)
    expect(await checked(twice.id)).toEqual({ state: 'ready', strings: 2 })
    const { value: empty } = await upload('c.po', 'msgid ""\nmsgstr "Language: tr\\n"\n')
    expect(await checked(empty.id)).toEqual({ state: 'ready', strings: 0 })
  })

  it('says of a broken one why, in one line without its path', async () => {
    const { value: file } = await upload('a.po', BROKEN)
    const found = await checked(file.id)
    expect(found).toEqual({ state: 'unreadable', reason: expect.stringMatching(/^Error parsing PO data: .*line \d+/) })
    expect(JSON.stringify(found)).not.toContain(root)
    expect(JSON.stringify(found)).not.toContain('\\n')
  })

  // Issue #117: these were the words of a TypeError once.
  it.each([['with no header', 'msgid "Cart"\nmsgstr "Sepet"\n'], ['with nothing in it', '\n']])('says it of one %s, in words for a person', async (_what, content) => {
    const { value: file } = await upload('a.po', content)
    expect(await checked(file.id)).toEqual({ state: 'unreadable', reason: 'a.po has no header entry (msgid ""); add one before loading the catalogue' })
  })

  it('reads each once, however often it is asked for, until it changes on the disk', async () => {
    const { value: file } = await upload('a.po', PO)
    expect(await Promise.all([checked(file.id), checked(file.id), checked(file.id)])).toEqual(Array(3).fill({ state: 'ready', strings: 2 }))
    expect(started).toHaveBeenCalledTimes(1)
    writeFileSync(join(folder, 'a.po'), BROKEN)
    expect(await checked(file.id)).toMatchObject({ state: 'unreadable' })
    expect(started).toHaveBeenCalledTimes(2)
  })

  it('answers others meanwhile, says that it is not done, and reads one at a time', async () => {
    const files = [await upload('a.po', large(60_000)), await upload('b.po', PO)].map(({ value }) => value.id)
    expect(await ask(files[0]!)).toEqual({ state: 'checking' })
    let slowest = 0
    let atOnce = 0
    const sampling = setInterval(() => (atOnce = Math.max(atOnce, liveAgents())), 5)
    onTestFinished(() => clearInterval(sampling))
    const done = new Set<string>()
    while (done.size < 2) {
      for (const id of files) {
        const asked = performance.now()
        if ((await ask(id)).state !== 'checking') done.add(id)
        // A question waits a moment for its answer, and nothing holds it longer.
        slowest = Math.max(slowest, performance.now() - asked)
      }
    }
    expect(await ask(files[0]!)).toEqual({ state: 'ready', strings: 60_002 })
    expect(atOnce).toBe(1)
    expect(slowest).toBeLessThan(700)
  })

  it('begins the next only when the one before has ended', async () => {
    const ends: Array<() => void> = []
    started.mockImplementation(() => new Promise((resolve) => ends.push(() => resolve({ state: 'ready', strings: ends.length }))))
    onTestFinished(() => void started.mockReset().mockImplementation(realAsk))
    const [first, second] = [await upload('a.po', PO), await upload('b.po', PO)].map(({ value }) => value.id) as [string, string]
    await Promise.all([ask(first), ask(second)])
    expect(started).toHaveBeenCalledTimes(1)
    ends[0]!()
    expect(await checked(first)).toEqual({ state: 'ready', strings: 1 })
    expect(started).toHaveBeenCalledTimes(2)
    ends[1]!()
    expect(await checked(second)).toEqual({ state: 'ready', strings: 2 })
  })

  it('says nothing of a file by what it was before the check had ended', async () => {
    const { value: file } = await upload('a.po', PO)
    started.mockImplementationOnce(async () => {
      writeFileSync(join(folder, 'a.po'), BROKEN)
      return { state: 'ready', strings: 2 }
    })
    expect(await ask(file.id)).toEqual({ state: 'checking' })
    expect(await checked(file.id)).toMatchObject({ state: 'unreadable' })
  })

  it('says of one that takes more memory than there is that it is too large', async () => {
    const { value: file } = await upload('a.po', large(100_000))
    vi.stubEnv('NODE_OPTIONS', '--max-old-space-size=60')
    onTestFinished(() => void vi.unstubAllEnvs())
    expect(await checked(file.id)).toEqual({ state: 'unreadable', reason: 'It is too large to be read on this computer.' })
  })

  describe('that did not come to an end', () => {
    const startReview = async (fileId: string) => (await api.post('/api/runs', { kind: 'review', fileId })).status

    it('says only that, for a process that was ended, and looks again later', async () => {
      const { value: file } = await upload('a.po', large(60_000))
      const asked = checked(file.id)
      await vi.waitFor(() => expect(liveAgents()).toBe(1))
      killAgents()
      expect(await asked).toEqual({ state: 'unchecked' })
      // For every window that asks just now, or none would ever hear of it.
      expect(await ask(file.id)).toEqual({ state: 'unchecked' })
      expect(started).toHaveBeenCalledTimes(1)
      const later = Date.now() + 10_000
      vi.spyOn(Date, 'now').mockReturnValue(later)
      onTestFinished(() => void vi.mocked(Date.now).mockRestore())
      expect(await checked(file.id)).toEqual({ state: 'ready', strings: 60_002 })
    })

    it('says the same where no process can be started, and lets a run find out', async () => {
      const { value: file } = await upload('a.po', PO)
      const { execPath } = process
      process.execPath = join(root, 'no-node')
      onTestFinished(() => void (process.execPath = execPath))
      expect(await checked(file.id)).toEqual({ state: 'unchecked' })
      expect(await startReview(file.id)).toBe(200)
    })

    it('says the same of one that takes too long, and ends it', async () => {
      let signal: AbortSignal | undefined
      started.mockImplementationOnce((_name, _args, given) => {
        signal = given
        return new Promise((_, fail) => given.addEventListener('abort', () => fail(new Error('It was stopped.'))))
      })
      const { value: file } = await upload('a.po', PO)
      const path = join(folder, 'a.po')
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      onTestFinished(() => void vi.useRealTimers())
      const first = checkFile(services, path)
      await vi.advanceTimersByTimeAsync(400)
      expect(await first).toEqual({ state: 'checking' })
      await vi.advanceTimersByTimeAsync(90_000)
      expect(signal!.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(signal!.aborted).toBe(true)
      vi.useRealTimers()
      expect((await ask(file.id)).state).toBe('unchecked')
    })
  })

  it('has the start refuse a file that it found unreadable, in its words, and only as long as that is so', async () => {
    const { value: file } = await upload('a.po', 'msgid "Cart"\nmsgstr "Sepet"\n')
    const { value: other } = await upload('b.po', BROKEN)
    const run = (body: object) => api.post('/api/runs', body)
    await checked(file.id)
    const calls = started.mock.calls.length
    for (const body of [{ kind: 'review', fileId: file.id }, { kind: 'translate', fileId: file.id, mode: 'pending', engine: 'none' }]) {
      expect(await run(body)).toMatchObject({ status: 409, value: { message: 'This file cannot be read. a.po has no header entry (msgid ""); add one before loading the catalogue' } })
    }
    // One that nobody has checked is started, and not read for it.
    expect((await run({ kind: 'review', fileId: other.id })).status).toBe(200)
    expect(started).toHaveBeenCalledTimes(calls)
    writeFileSync(join(folder, 'a.po'), PO)
    expect((await run({ kind: 'review', fileId: file.id })).status).toBe(200)
  })

  it('gives up one that nobody asks about any more, for the one that is asked for', async () => {
    const [first, second] = [await upload('a.po', large(200_000)), await upload('b.po', PO)].map(({ value }) => value.id) as [string, string]
    expect(await ask(first)).toEqual({ state: 'checking' })
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000)
    onTestFinished(() => void vi.mocked(Date.now).mockRestore())
    expect(await checked(second)).toEqual({ state: 'ready', strings: 2 })
    expect(liveAgents()).toBe(0)
    // And it begins anew when it is asked for again.
    expect(await ask(first)).toEqual({ state: 'checking' })
    killAgents()
  })

  it('does not keep what it read of a file that was changed under it', async () => {
    const { value: file } = await upload('a.po', large(60_000))
    expect(await ask(file.id)).toEqual({ state: 'checking' })
    writeFileSync(join(folder, 'a.po'), PO)
    expect(await checked(file.id)).toEqual({ state: 'ready', strings: 2 })
  })

  it('says that a run has it, and reads it when that has ended', async () => {
    const { value: file } = await upload('a.po', PO)
    const jobs = services.jobs as FakeJobs
    jobs.put({ id: 'r', kind: 'translate' }, [], [join(folder, 'a.po')])
    expect(await ask(file.id)).toEqual({ state: 'held' })
    expect(started).not.toHaveBeenCalled()
    jobs.change('r', { state: 'done', endedAt: 2 })
    expect(await checked(file.id)).toEqual({ state: 'ready', strings: 2 })
  })

  it('is refused for what is no catalogue, for a file that is gone, and for an id nobody gave out', async () => {
    const { value: csv } = await upload('a.csv', 'en,tr')
    expect((await api.get(`/api/files/${csv.id}/strings`)).status).toBe(400)
    const { value: po } = await upload('a.po', PO)
    rmSync(join(folder, 'a.po'))
    expect((await api.get(`/api/files/${po.id}/strings`)).status).toBe(404)
    expect((await api.get('/api/files/nope/strings')).status).toBe(404)
  })
})

describe('an upload', () => {
  it('is saved as it came, under its own name, and answered with an id that opens it', async () => {
    const body = Buffer.from([0, 1, 2, 0xff, 0x0d, 0x0a])
    const { status, value } = await upload('çeviri tr.po', body)
    expect(status).toBe(200)
    expect(value).toEqual({ id: expect.stringMatching(/^[\w-]{22}$/) as string, name: 'çeviri tr.po', size: 6, modifiedAt: expect.any(Number) as number })
    expect(readFileSync(join(folder, 'çeviri tr.po'))).toEqual(body)
    expect(inFolder()).toEqual(['çeviri tr.po'])
  })

  it('does not replace a file, and says the name it took', async () => {
    await upload('a.po', 'one')
    expect((await upload('a.po', 'two')).value.name).toBe('a (2).po')
    expect((await upload('a.po', 'three')).value.name).toBe('a (3).po')
    expect(['a.po', 'a (2).po', 'a (3).po'].map((name) => readFileSync(join(folder, name), 'utf8'))).toEqual(['one', 'two', 'three'])
  })

  it('gives each of several at once a name of its own', async () => {
    const all = await Promise.all(['1', '2', '3', '4', '5'].map((body) => upload('a.po', body)))
    expect(new Set(all.map(({ value }) => value.name)).size).toBe(5)
    expect(inFolder()).toHaveLength(5)
  })

  it.each(['a.po', 'A.PO', 'a.pot', 'a.tmx', 'a.csv', 'com.po', 'console.po', 'a (2).po', '-rf.po', 'x'.repeat(197) + '.po'])('takes the name %s', async (name) => {
    expect((await upload(name)).status).toBe(200)
  })

  it.each([
    '', 'a', 'a.exe', 'a.po.exe', 'a.mo', '.po', '.a.po', '../a.po', 'x/a.po', 'x\\a.po', '..\\a.po', '/etc/a.po', 'C:\\a.po', 'a:b.po',
    'a\u0000.po', 'a\n.po', '\u001b[2J.po', 'a\u0085.po', 'CON.po', 'nul.po', 'Aux .po', 'COM1.po', 'lpt9.tr.po', 'com¹.po', 'conin$.csv',
    'a*.po', 'a?.po', 'a|b.po',
    // N-33: a pattern to the command line.
    'a[1].po', 'a{b,c}.po', 'a].po', 'a}.po',
    // N-32: these turn the letters around, so gpj.po can read as op.jpg.
    ...['\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069', '\u200e', '\u200f', '\u061c'].map((c) => `a${c}b.po`),
    'x'.repeat(198) + '.po', 'ç'.repeat(99) + '.po',
  ])('refuses the name %j and writes nothing', async (name) => {
    const { status, value } = await upload(name)
    expect([status, typeof value.message]).toEqual([400, 'string'])
    expect(inFolder()).toEqual([])
  })

  it('refuses one with no name, no bytes, or that is not sent as bytes', async () => {
    expect((await send(api.port, '/api/files', { method: 'POST', headers: bytes(), body: 'x' })).status).toBe(400)
    expect((await upload('a.po', '')).status).toBe(400)
    expect((await api.post('/api/files?name=a.po', { some: 'json' })).status).toBe(415)
    expect(inFolder()).toEqual([])
  })

  // Persian and many emoji are written with them.
  it.each(['نامه\u200cها.po', '👩\u200d💻.po'])('takes a name with a joiner in it (N-32): %s', async (name) => {
    expect((await upload(name)).value.name).toBe(name)
  })

  it('clears away what a server that was killed left of an upload, once it is an hour old (N-30)', async () => {
    mkdirSync(folder)
    const hourAgo = Date.now() / 1000 - 3700
    const put = (name: string, at?: number): void => {
      writeFileSync(join(folder, name), 'x')
      if (at !== undefined) utimesSync(join(folder, name), at, at)
    }
    const old = `.upload-${'a'.repeat(16)}`
    const fresh = `.upload-${'b'.repeat(16)}`
    put(old, hourAgo)
    put(fresh)
    // The person's own, whatever they look like.
    const own = ['.upload-notes', `.upload-${'a'.repeat(17)}`, `x.upload-${'a'.repeat(16)}`]
    for (const name of own) put(name, hourAgo)
    expect((await upload('a.po')).status).toBe(200)
    expect(inFolder()).toEqual([...own, fresh, 'a.po'].sort())
  })

  it('leaves no empty file under its name when it cannot be moved there (N-37)', () => {
    mkdirSync(folder)
    expect(() => moveToFreeName(join(root, 'not-there'), folder, 'a.po')).toThrow('ENOENT')
    expect(inFolder()).toEqual([])
  })

  it('takes exactly 50 MiB', async () => {
    const { status, value } = await upload('big.po', Buffer.alloc(50 * MiB, 10))
    expect([status, value.size]).toEqual([200, 50 * MiB])
  })

  /**
   * With no length, sends one byte more than fits and never ends, so an answer
   * shows that the server did not wait for the rest. With one, sends nothing.
   */
  const tooMuch = (length?: number) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const headers = { ...bytes(), ...(length === undefined ? { 'transfer-encoding': 'chunked' } : { 'content-length': String(length) }) }
      const req = request({ host: '127.0.0.1', port: api.port, path: '/api/files?name=big.po', method: 'POST', headers, agent: false }, (res) => {
        let body = ''
        res.setEncoding('utf8').on('data', (c: string) => (body += c)).on('end', () => {
          resolve({ status: res.statusCode ?? 0, body })
          req.destroy()
        })
      })
      req.on('error', reject)
      if (length === undefined) req.write(Buffer.alloc(50 * MiB + 1, 10))
      else req.flushHeaders()
    })

  it('is refused with 413 once it is larger, and leaves no part of it', async () => {
    const { status, body } = await tooMuch()
    expect([status, body]).toEqual([413, expect.stringContaining('50 MiB')])
    expect(inFolder()).toEqual([])
    expect(errors).toEqual([])
  })

  it('is refused before any of it is read when it says that it is larger', async () => {
    expect((await tooMuch(50 * MiB + 1)).status).toBe(413)
    expect(inFolder()).toEqual([])
  })

  it('leaves nothing when the page goes away in the middle, and that is no error', async () => {
    const req = request({ host: '127.0.0.1', port: api.port, path: '/api/files?name=a.po', method: 'POST', headers: { ...bytes(), 'content-length': '1000' }, agent: false })
    req.on('error', () => {})
    req.write('part')
    await vi.waitFor(() => expect(inFolder()).toHaveLength(1))
    // Not under its name while it is not whole, and not shown.
    expect(inFolder()[0]).toMatch(/^\.upload-/)
    expect(await list()).toEqual([])
    req.destroy()
    await vi.waitFor(() => expect(inFolder()).toEqual([]))
    await wait(50)
    expect(errors).toEqual([])
  })
})

describe('the list', () => {
  it('has the .po files of the folder, the newest first, with ids that stay', async () => {
    mkdirSync(join(folder, 'folder.po'), { recursive: true })
    for (const [name, at] of [['old.po', 100], ['new.po', 300], ['mid.PO', 200], ['a.pot', 400], ['notes.txt', 400], ['.hidden.po', 400]] as const) {
      writeFileSync(join(folder, name), name)
      utimesSync(join(folder, name), at, at)
    }
    const files = await list()
    expect(files.map(({ name, size, modifiedAt }) => [name, size, modifiedAt])).toEqual([['new.po', 6, 300_000], ['mid.PO', 6, 200_000], ['old.po', 6, 100_000]])
    expect((await list()).map(({ id }) => id)).toEqual(files.map(({ id }) => id))
  })

  // Else the page offers a review of what a review wrote.
  it('marks what a review wrote', async () => {
    mkdirSync(folder)
    for (const name of ['a.po', 'a-repaired.po', 'a-problems.po', 'A-Repaired.PO', 'repaired.po', 'my-problems-tr.po']) writeFileSync(join(folder, `${name === 'A-Repaired.PO' ? 'b' : ''}${name}`), '')
    const marks = Object.fromEntries((await list()).map((file) => [file.name, file.isReviewOutput]))
    expect(marks).toEqual({ 'a.po': undefined, 'a-repaired.po': true, 'a-problems.po': true, 'bA-Repaired.PO': true, 'repaired.po': undefined, 'my-problems-tr.po': undefined })
    expect(Object.keys((await list()).find(({ name }) => name === 'a.po')!)).not.toContain('isReviewOutput')
  })

  it.skipIf(!posix)('leaves out a link that leads out of the folder, and has one that stays inside', async () => {
    mkdirSync(folder)
    writeFileSync(join(root, 'secret.po'), 'secret')
    writeFileSync(join(folder, 'a.po'), 'a')
    symlinkSync(join(root, 'secret.po'), join(folder, 'out.po'))
    symlinkSync(join(folder, 'a.po'), join(folder, 'in.po'))
    symlinkSync(join(folder, 'gone'), join(folder, 'dangling.po'))
    expect((await list()).map(({ name }) => name).sort()).toEqual(['a.po', 'in.po'])
  })

  // The start of the name is the same, and the folder is not.
  it.skipIf(!posix)('does not take a folder beside it for the folder', async () => {
    mkdirSync(folder)
    mkdirSync(`${folder}-2`)
    writeFileSync(join(`${folder}-2`, 'x.po'), 'x')
    symlinkSync(join(`${folder}-2`, 'x.po'), join(folder, 'x.po'))
    expect(await list()).toEqual([])
  })
})

describe('a download', () => {
  it('gives the bytes under the file name, in a form every browser reads', async () => {
    const { value } = await upload(`l'été (1).po`, 'içerik')
    const res = await send(api.port, `/api/files/${value.id}`, { headers: api.headers })
    expect([res.status, res.body]).toEqual([200, 'içerik'])
    expect(res.headers).toMatchObject({
      'content-type': 'application/octet-stream',
      'content-length': '7',
      'content-disposition': `attachment; filename="l'_t_ (1).po"; filename*=UTF-8''l%27%C3%A9t%C3%A9%20%281%29.po`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
  })

  it('gives an empty file', async () => {
    mkdirSync(folder)
    writeFileSync(join(folder, 'empty.po'), '')
    const [file] = await list()
    expect(await send(api.port, `/api/files/${file!.id}`, { headers: api.headers })).toMatchObject({ status: 200, body: '' })
  })

  it('needs an id this server gave out: a path or a name is none', async () => {
    await upload('a.po')
    for (const id of ['a.po', join(folder, 'a.po'), '../a.po', '/etc/passwd', 'constructor', '__proto__']) {
      expect((await api.get(`/api/files/${encodeURIComponent(id)}`)).status).toBe(404)
      expect((await api.post(`/api/files/${encodeURIComponent(id)}/reveal`, {})).status).toBe(404)
      expect((await api.post('/api/runs', { kind: 'review', fileId: id })).status).toBe(404)
    }
    for (const fileId of [undefined, null, 1, ['a'], {}]) expect((await api.post('/api/runs', { kind: 'review', fileId })).status).toBe(404)
    expect(showInFolder).not.toHaveBeenCalled()
  })

  it.skipIf(!posix)('is refused when a link has taken the place of the file, or of a folder on the way', async () => {
    const { value } = await upload('a.po')
    writeFileSync(join(root, 'secret.po'), 'secret')
    rmSync(join(folder, 'a.po'))
    symlinkSync(join(root, 'secret.po'), join(folder, 'a.po'))
    const refused = await api.get(`/api/files/${value.id}`)
    expect([refused.status, refused.res.body]).toEqual([403, expect.not.stringContaining('secret')])

    rmSync(join(folder, 'a.po'))
    writeFileSync(join(folder, 'a.po'), 'back')
    renameSync(folder, `${folder}-moved`)
    symlinkSync(`${folder}-moved`, folder)
    expect((await api.get(`/api/files/${value.id}`)).status).toBe(403)
  })

  // Between the two, a run or somebody else can put anything there.
  it.skipIf(!posix)('does not follow a link that takes the place of the file after the check', async () => {
    const { value } = await upload('a.po')
    writeFileSync(join(root, 'secret.po'), 'secret')
    const pathOf = services.files.pathOf
    vi.spyOn(services.files, 'pathOf').mockImplementation((id) => {
      const path = pathOf(id)
      rmSync(path)
      symlinkSync(join(root, 'secret.po'), path)
      return path
    })
    const res = await send(api.port, `/api/files/${value.id}`, { headers: api.headers })
    expect([res.status, res.body]).toEqual([500, expect.not.stringContaining('secret')])
    expect(errors).toEqual([expect.objectContaining({ code: 'ELOOP' })])
  })

  it('answers 404 for one that was deleted, and reports one that cannot be read', async () => {
    const { value } = await upload('a.po')
    if (posix && process.getuid!() !== 0) {
      chmodSync(join(folder, 'a.po'), 0)
      expect((await api.get(`/api/files/${value.id}`)).status).toBe(500)
      expect(errors).toHaveLength(1)
    }
    rmSync(join(folder, 'a.po'))
    expect((await api.get(`/api/files/${value.id}`)).status).toBe(404)
  })
})

// The settings can change while the page still shows the old list.
it('refuses the ids of the old folder on every route once the settings name another', async () => {
  const jobs = fakeJobs()
  const its = await startApi(fakeServices({ jobs, showInFolder }))
  try {
    mkdirSync(folder)
    writeFileSync(join(folder, 'a.po'), 'old')
    const [file] = (await its.get('/api/files')).value as FileInfo[]
    expect((await send(its.port, `/api/files/${file!.id}`, { headers: its.headers })).body).toBe('old')
    saveConfig({ fetchDir: join(root, 'two') })
    expect((await its.get('/api/files')).value).toEqual([])
    const statuses = [
      (await send(its.port, `/api/files/${file!.id}`, { headers: its.headers })).status,
      (await its.post(`/api/files/${file!.id}/reveal`, {})).status,
      (await its.post('/api/runs', { kind: 'review', fileId: file!.id })).status,
    ]
    expect(statuses).toEqual([403, 403, 403])
    expect(jobs.started).toEqual([])
    expect(showInFolder).not.toHaveBeenCalled()
    // It is the folder that counts, not that it once changed.
    saveConfig({ fetchDir: folder })
    expect((await send(its.port, `/api/files/${file!.id}`, { headers: its.headers })).body).toBe('old')
  } finally {
    await its.server.close()
  }
})

it('shows a file in its folder', async () => {
  const { value } = await upload('a.po')
  expect((await api.post(`/api/files/${value.id}/reveal`, {})).value).toEqual({ opened: true })
  expect(showInFolder).toHaveBeenCalledWith(folder, join(folder, 'a.po'))
  showInFolder.mockResolvedValueOnce(false)
  expect((await api.post(`/api/files/${value.id}/reveal`, {})).value).toEqual({ opened: false })
})

// `open` starts a program on macOS, and the command can set any folder.
it('opens no program in the place of a folder', async () => {
  onMacOS()
  const program = join(folder, 'Thing.app')
  mkdirSync(program, { recursive: true })
  saveConfig({ fetchDir: program })
  const { value } = await upload('a.po')
  expect((await api.post(`/api/files/${value.id}/reveal`, {})).status).toBe(403)
  expect(showInFolder).not.toHaveBeenCalled()
})

describe('the working folder', () => {
  it.skipIf(!posix)('is polyglots in the home folder when the settings name none, made for its owner alone (N-21)', async () => {
    saveConfig({ fetchDir: ' ' })
    expect((await upload('a.po')).status).toBe(200)
    expect(readdirSync(visibleDir())).toEqual(['a.po'])
    expect(statSync(visibleDir()).mode & 0o777).toBe(0o700)
    // The folder can have been there before, open to others.
    expect(statSync(join(visibleDir(), 'a.po')).mode & 0o777).toBe(0o600)
  })

  // The server has no folder of its own to start from.
  it('takes a relative one from there, and not from where the server started', async () => {
    saveConfig({ fetchDir: 'exports' })
    await upload('a.po')
    expect(readdirSync(join(visibleDir(), 'exports'))).toEqual(['a.po'])
  })

  it('says so when it cannot be made', async () => {
    writeFileSync(folder, 'a file')
    const { status, value } = await upload('a.po')
    expect([status, value.message]).toEqual([500, expect.stringContaining(folder)])
  })
})
