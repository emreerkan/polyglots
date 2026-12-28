import { describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { saveConfig } from '../../src/config.js'
import { openJobsDb } from '../../src/jobs/db.js'
import { serveJobsDir, visibleDir } from '../../src/paths.js'
import type { FileInfo, JobEvent, ReplyAnswer, RunDetail, RunInfo } from '../../src/serve/api-types.js'
import { fakeClaude, samplePo, tsxCli } from '../integration/helpers.js'
import { EXPORT, follow, heldAgent, isGone, openPage, posix, session, signal, startServer, statusOf, TIMEOUT_MS, useFullServer } from './full-server.js'
import { own, send } from './helpers.js'

// The whole path once, with the parts of full-server.ts. What each part does
// with odd input is for its own tests.

useFullServer()

const eventOf = <T>(events: JobEvent[], type: string) => events.find(({ event }) => event.type === type)?.event as T | undefined
const seqs = (events: JobEvent[]): number[] => events.map(({ seq }) => seq)
const upTo = (count: number): number[] => Array.from({ length: count }, (_, i) => i)

describe('the page', () => {
  it('comes with its script and its styles, at any address that is not a file', async () => {
    const { port } = await startServer()
    const get = (path: string) => send(port, path)
    const page = await get('/')
    expect(page).toMatchObject({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
    expect(page.body).toContain('<div id="root">')
    for (const [path, type] of [['/app.js', 'text/javascript'], ['/app.css', 'text/css']] as const) {
      expect(page.body).toContain(path)
      expect(await get(path)).toMatchObject({ status: 200, headers: { 'content-type': `${type}; charset=utf-8` } })
    }
    // A reload of a run's address, which only the page can read.
    expect(await get('/review/12')).toMatchObject({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: page.body })
  }, TIMEOUT_MS)
})

describe.skipIf(!posix)('a review, from the upload to the reply', () => {
  it('ends with its numbers, its strings, a file to take and a reply for the project', async () => {
    const server = await startServer()
    const page = await openPage(server)
    const file = await page.upload()
    expect(file.name).toBe(EXPORT)
    const started = await page.start({ kind: 'review', fileId: file.id })
    const stream = follow(page, started.id)
    // The end of a job. A `done` comes for each file.
    expect(await stream.until('exit')).toMatchObject({ code: 0 })
    stream.close()

    const { events } = stream
    expect(seqs(events)).toEqual(upTo(events.length))
    expect(eventOf(events, 'start')).toMatchObject({
      total: 12,
      reviewable: 6,
      project: 'Plugins - Sample Forms - Stable (latest release)',
      reviewer: 'claude',
      locale: 'tr',
    })
    const { entries } = eventOf<{ entries: unknown[] }>(events, 'entries')!
    expect(entries).toHaveLength(6)
    expect(entries).toContainEqual(expect.objectContaining({ msgid: 'Settings', outcome: 'repaired', was: 'Ayarlar', text: '[tr] onarildi' }))
    expect(entries).toContainEqual(expect.objectContaining({ msgid: 'Forms', outcome: 'approved', text: 'Formlar' }))
    expect(eventOf(events, 'done')).toMatchObject({ summary: { reviewed: 6, problems: 1, repaired: 1, approvable: 5, unreviewed: 0 } })

    const { job } = await page.get<RunDetail>(`/api/runs/${started.id}`)
    expect(job).toMatchObject({ state: 'done', title: EXPORT, files: [{ id: file.id, name: EXPORT }] })

    const results = await page.get<FileInfo[]>(`/api/runs/${job.id}/files`)
    expect(results.map(({ name }) => name)).toEqual([EXPORT.replace('.po', '-repaired.po')])
    const onDisk = readFileSync(join(visibleDir(), results[0]!.name), 'utf8')
    expect(onDisk).toContain('msgstr "[tr] onarildi"')
    expect((await page.raw(`/api/files/${results[0]!.id}`)).body).toBe(onDisk)
    // What was sent is as it was.
    expect(readFileSync(join(visibleDir(), EXPORT))).toEqual(readFileSync(samplePo))

    const { reply } = await page.get<ReplyAnswer>(`/api/runs/${job.id}/reply?requester=contributor`)
    expect(reply).toContain('Hello @contributor')
    expect(reply).toContain('https://translate.wordpress.org/projects/wp-plugins/sample-forms/stable/tr/default/')

    await isGone(started.pid)
    expect(server.err).toEqual([])
  }, TIMEOUT_MS)

  it('is for nobody but the page', async () => {
    const page = await openPage(await startServer())
    const elsewhere = await openPage(await startServer())
    const file = await page.upload()
    const { id, pid } = await page.start({ kind: 'review', fileId: file.id })
    const stream = follow(page, id)
    await stream.until('exit')
    stream.close()
    const [result] = await page.get<FileInfo[]>(`/api/runs/${id}/files`)

    const { port } = page
    const body = readFileSync(samplePo)
    const bytes = { ...own(port), 'content-type': 'application/octet-stream' }
    const reads = ['/api/files', `/api/files/${result!.id}`, '/api/runs', `/api/runs/${id}`, `/api/runs/${id}/files`, `/api/runs/${id}/reply`, `/api/events?job=${id}`]
    const writes = [
      { path: `/api/files?name=${EXPORT}`, headers: bytes, body },
      { path: '/api/runs', headers: own(port), body: JSON.stringify({ kind: 'review', fileId: file.id }) },
      { path: `/api/runs/${id}/control`, headers: own(port), body: JSON.stringify({ word: 'stop' }) },
    ]
    const statuses = async (headers: Record<string, string>, only: 'all' | 'reads' | 'writes' = 'all') => {
      const answers = [
        ...(only !== 'writes' ? reads.map((path) => statusOf(port, path, { headers })) : []),
        ...(only !== 'reads' ? writes.map((one) => statusOf(port, one.path, { method: 'POST', headers: { ...one.headers, ...headers }, body: one.body })) : []),
      ]
      return [...new Set(await Promise.all(answers))]
    }
    const signedIn = session(page.token)
    // The page itself is let in at the same addresses. Without this, a route
    // that has another name by now would pass for one that is refused.
    expect(await statuses(signedIn, 'reads')).toEqual([200])
    const control = writes.at(-1)!
    expect(await statusOf(port, control.path, { method: 'POST', headers: { ...control.headers, ...signedIn }, body: control.body })).toBe(200)

    expect(await statuses({})).toEqual([401])
    expect(await statuses(session(elsewhere.token))).toEqual([401])
    expect(await statuses({ ...signedIn, host: 'polyglots.example' })).toEqual([421])
    expect(await statuses({ ...signedIn, origin: 'https://polyglots.example' }, 'writes')).toEqual([403])
    expect(await statuses({ ...signedIn, 'content-type': 'application/x-www-form-urlencoded' }, 'writes')).toEqual([415])
    // The page may do much, but to end the server is for a command.
    expect((await send(port, '/api/system/stop', { method: 'POST', headers: { ...own(port), ...signedIn }, body: '{}' })).status).toBe(401)

    // And none of it did anything.
    expect(await page.get<RunInfo[]>('/api/runs')).toHaveLength(1)
    expect(readdirSync(visibleDir()).sort()).toEqual([EXPORT.replace('.po', '-repaired.po'), EXPORT])
    await isGone(pid)
  }, TIMEOUT_MS)
})

// Stopped as Ctrl+C stops it. Both servers are in the process of this test, one
// after the other, and only the review has one of its own. So this is no proof
// for a server whose process is killed.
describe.skipIf(!posix)('a server that is stopped while a review goes', () => {
  it('leaves the review going, and a new server follows it to its end with every event once', async () => {
    const agent = heldAgent()
    // Six batches.
    saveConfig({ defaultLocale: 'tr', batchSize: 1 })
    const first = await startServer()
    const page = await openPage(first)
    const { id, pid } = await page.start({ kind: 'review', fileId: (await page.upload()).id })
    const before = follow(page, id)
    agent.may(1)
    await before.until('batch-done')
    expect(await first.stop()).toBe(0)
    await before.ended()

    // It goes on with no server there.
    expect(signal(pid, 0)).toBe(true)
    const written = (): JobEvent['event'][] =>
      readFileSync(join(serveJobsDir(), id, 'events.ndjson'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as JobEvent['event'])
    agent.may(2)
    await vi.waitFor(() => expect(written().filter(({ type }) => type === 'batch-done')).toHaveLength(2), { timeout: 10_000, interval: 50 })

    const second = await startServer()
    // The token of the first is worth nothing now.
    expect((await send(second.port, `/api/runs/${id}`, { headers: session(page.token) })).status).toBe(401)
    const again = await openPage(second)
    expect((await again.get<RunDetail>(`/api/runs/${id}`)).job.state).toBe('running')
    const after = follow(again, id, before.events.at(-1)!.seq)
    await after.until('batch-done')
    agent.may('all')
    expect(await after.until('exit')).toMatchObject({ code: 0 })
    after.close()

    const all = [...before.events, ...after.events]
    expect(seqs(all)).toEqual(upTo(all.length))
    expect(all.map(({ event }) => event)).toEqual(written())
    expect(all.filter(({ event }) => event.type === 'batch-done')).toHaveLength(6)
    expect((await again.get<RunDetail>(`/api/runs/${id}`)).job.state).toBe('done')
    expect(await again.get<FileInfo[]>(`/api/runs/${id}/files`)).toHaveLength(1)
    await isGone(pid)
    expect([...first.err, ...second.err]).toEqual([])
  }, TIMEOUT_MS)
})

// How a run ended is said in three places: by the job, by its row in jobs.db and
// by the exit code. With the real command line, since none of them asks another.
describe.skipIf(!posix)('a review whose agent fails again and again', () => {
  /** An agent that answers two questions, and none of the six after them: three batches, each asked twice. Gives how often it was asked. */
  function failingAgent(): () => number {
    const dir = join(visibleDir(), '..', 'agent')
    mkdirSync(dir)
    writeFileSync(join(dir, 'claude'), `#!/bin/sh
case " $* " in
*' -p '*)
echo asked >> '${dir}/asked'
n=$(($(wc -l < '${dir}/asked')))
if [ $n -gt 2 ] && [ $n -le 8 ]; then echo 'Usage limit reached.' >&2; exit 1; fi ;;
esac
exec '${process.execPath}' '${fakeClaude}' "$@"
`, { mode: 0o755 })
    vi.stubEnv('POLYGLOTS_CLAUDE_BIN', join(dir, 'claude'))
    return () => readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n').length
  }

  it('is failed everywhere, with its reason, and the next one asks only for what is left', async () => {
    const asked = failingAgent()
    // Six batches.
    saveConfig({ defaultLocale: 'tr', batchSize: 1 })
    const page = await openPage(await startServer())
    const file = await page.upload()
    const review = async () => {
      const { id, pid } = await page.start({ kind: 'review', fileId: file.id })
      const stream = follow(page, id)
      const { code } = (await stream.until('exit')) as { code?: unknown }
      stream.close()
      await isGone(pid)
      const { job } = await page.get<RunDetail>(`/api/runs/${id}`)
      const db = openJobsDb()
      const { ended } = db.prepare<[number], { ended: string | null }>('SELECT ended FROM run WHERE id = ?').get(job.runIds[0]!)!
      db.close()
      return { state: job.state, reason: job.reason, code, ended, events: stream.events }
    }

    const first = await review()
    expect(first).toMatchObject({ state: 'failed', code: 1, ended: 'failed', reason: expect.stringMatching(/^3 batches failed in a row: .*Usage limit reached/) })

    expect(asked()).toBe(8)
    const second = await review()
    expect(second).toMatchObject({ state: 'done', reason: undefined, code: 0, ended: null })
    expect(asked()).toBe(8 + 4)
    expect(eventOf(second.events, 'cached')).toMatchObject({ entries: 2 })
    expect(eventOf(second.events, 'done')).toMatchObject({ summary: { reviewed: 6, pending: 0 } })
  }, TIMEOUT_MS)

  it('leaves the other files of a list alone, and the next run asks only for the rest of its own', async () => {
    const asked = failingAgent()
    const [a, b] = ['a-tr.po', 'b-tr.po'].map((name) => join(visibleDir(), '..', name)) as [string, string]
    copyFileSync(samplePo, a)
    // Of its own words, or the answers for the first file would do for it.
    const source = readFileSync(samplePo, 'utf8')
    writeFileSync(b, `${source.slice(0, source.indexOf('\n\n') + 2)}msgid "Harbour"\nmsgstr "Liman"\n\nmsgid "Lantern"\nmsgstr "Fener"\n`)
    const review = () => {
      const { status, stdout } = spawnSync(process.execPath, [tsxCli, resolve('src/bin.ts'), 'review', a, b, '--locale', 'tr', '--batch-size', '1', '--json-events'], { encoding: 'utf8' })
      const events = stdout.trim().split('\n').map((line) => JSON.parse(line) as { type: string; [name: string]: any })
      const summaries = Object.fromEntries(events.filter(({ type }) => type === 'done').map(({ summary }) => [summary.file === a ? 'a' : 'b', summary]))
      return { status, summaries }
    }

    const first = review()
    expect(first).toMatchObject({ status: 1 })
    expect(first.summaries.a).toMatchObject({ pending: 4, failed: expect.stringMatching(/^3 batches failed in a row: /) })
    expect(first.summaries.b).toMatchObject({ reviewed: 2, pending: 0 })
    expect(asked()).toBe(8 + 2)

    const second = review()
    expect(second).toMatchObject({ status: 0 })
    expect(second.summaries.a).toMatchObject({ reviewed: 6, pending: 0 })
    expect(asked()).toBe(8 + 2 + 4)
  }, TIMEOUT_MS)
})
