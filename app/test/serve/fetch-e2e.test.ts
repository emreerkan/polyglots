import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { saveConfig } from '../../src/config.js'
import { visibleDir } from '../../src/paths.js'
import { reduceFetch, type FetchEvent } from '../../src/progress/fetch.js'
import type { FileInfo, ProjectsAnswer, RepliesAnswer, ReplyAnswer, RunDetail } from '../../src/serve/api-types.js'
import { exportUrl, localePageUrl } from '../../src/wporg/projects.js'
import { samplePo } from '../integration/helpers.js'
import { useFakeNetwork } from './fake-network.js'
import { follow, isGone, openPage, posix, session, startServer, TIMEOUT_MS, useFullServer, type Page } from './full-server.js'
import { own, send } from './helpers.js'

// A fetch and a translate the whole way, once each, against the real command
// line. The agent, WordPress.org and the local model are stand-ins.

useFullServer()

// The stand-in for the model answers in the processes of the runs alone. The
// server, which is this process, looks whether it is there before it starts one.
vi.mock('../../src/draft/discover.js', async (load) => ({
  ...(await load<typeof import('../../src/draft/discover.js')>()),
  checkLocalModel: async (target: object) => ({ ...target, state: 'installed' }),
}))

const post = async <T>(page: Page, path: string, body: unknown): Promise<T> => {
  const res = await send(page.port, path, { method: 'POST', headers: { ...own(page.port), ...session(page.token) }, body: JSON.stringify(body) })
  expect(res.status, res.body).toBe(200)
  return JSON.parse(res.body) as T
}
const themePage = readFileSync(join(import.meta.dirname, '../fixtures/wporg/theme-page.html'), 'utf8')
const catalogue = readFileSync(samplePo, 'utf8')

describe.skipIf(!posix)('a fetch, from the names to the replies', () => {
  it('reviews what waits in each project, and has a file and a reply for it', async () => {
    const pages = Object.fromEntries(['koji', 'twin'].map((slug) => [localePageUrl('wp-themes', slug, 'tr'), { body: themePage.replaceAll('/koji/', `/${slug}/`) }]))
    const asked = useFakeNetwork({
      ...pages,
      [exportUrl('wp-themes', 'koji', undefined, 'tr', 'waiting')]: { body: catalogue },
      // A page in the place of the file, as for somebody who is not signed in.
      [exportUrl('wp-themes', 'twin', undefined, 'tr', 'waiting')]: { body: '<html></html>' },
    })
    const server = await startServer()
    const page = await openPage(server)
    const { projects, unknown } = await post<ProjectsAnswer>(page, '/api/projects', { text: 'https://translate.wordpress.org/locale/tr/default/wp-themes/koji/\nwp-themes/twin\nwp-themes/no-such-one\nnot one' })
    expect(unknown).toEqual(['not one'])
    const job = await page.start({ kind: 'fetch', projectIds: projects.map(({ id }) => id), get: 'waiting' })
    const stream = follow(page, job.id)
    expect(await stream.until('exit')).toMatchObject({ code: 1 })
    stream.close()

    const detail = await page.get<RunDetail>(`/api/runs/${job.id}`)
    expect(detail.job).toMatchObject({ state: 'failed', title: 'wp-themes/koji and 2 more' })
    const state = reduceFetch(detail.events.map(({ event }) => event as unknown as FetchEvent), { now: Date.now(), isOver: true })
    expect(state).toMatchObject({ get: 'waiting', locale: 'tr' })
    expect(state.projects.map(({ input, state, count }) => [input, state, count])).toEqual([
      ['wp-themes/koji', 'done', 111], ['wp-themes/twin', 'failed', 111], ['wp-themes/no-such-one', 'not-found', undefined],
    ])
    expect(state.projects[0]!.review!.summary).toMatchObject({ repaired: 1, approvable: 5 })
    expect(asked().every((address) => /^https:\/\/(translate|api)\.wordpress\.org\/|^https:\/\/raw\.githubusercontent\.com\/|^https:\/\/[\w.]*github/.test(address))).toBe(true)

    // In the folder for the files, though the settings name none.
    const [file, ...others] = await page.get<FileInfo[]>(`/api/runs/${job.id}/files`)
    expect([file!.name, others]).toEqual(['wp-themes-koji-tr-repaired.po', []])
    expect(readFileSync(join(visibleDir(), file!.name), 'utf8')).toContain('[tr] onarildi')

    expect(await page.get<RepliesAnswer>(`/api/runs/${job.id}/replies`)).toMatchObject({ replies: [{ unit: 'wp-themes/koji', inputs: ['wp-themes/koji'], answer: { templates: ['approved'] } }] })
    const { reply } = await page.get<ReplyAnswer>(`/api/runs/${job.id}/reply?unit=wp-themes%2Fkoji&requester=contributor`)
    expect(reply).toContain('Hello @contributor')
    expect(reply).toContain('https://translate.wordpress.org/projects/wp-themes/koji/tr/default/')

    await isGone(job.pid)
    expect(server.err).toEqual([])
  }, TIMEOUT_MS)
})

describe.skipIf(!posix)('a translate, from the upload to the file', () => {
  it('writes what the model drafts and the agent reviews into the file', async () => {
    useFakeNetwork()
    saveConfig({ defaultLocale: 'tr', defaultDraftEngine: 'local' })
    const server = await startServer()
    const page = await openPage(server)
    const file = await page.upload()
    const job = await page.start({ kind: 'translate', fileId: file.id, mode: 'pending' })
    const stream = follow(page, job.id)
    expect(await stream.until('exit')).toMatchObject({ code: 0 })
    stream.close()

    expect(stream.events.find(({ event }) => event.type === 'start')!.event).toMatchObject({ total: 12, pending: 7, locale: 'tr' })
    expect(stream.events.find(({ event }) => event.type === 'done')!.event).toMatchObject({ summary: { translated: 7, skipped: 0 } })
    const { job: ended } = await page.get<RunDetail>(`/api/runs/${job.id}`)
    expect(ended).toMatchObject({ state: 'done', files: [{ id: file.id }] })
    // The same file, filled.
    expect((await page.get<FileInfo[]>(`/api/runs/${job.id}/files`)).map(({ id }) => id)).toEqual([file.id])
    expect((await page.raw(`/api/files/${file.id}`)).body).toContain('msgstr "[tr] Save Changes"')
    await isGone(job.pid)
    expect(server.err).toEqual([])
  }, TIMEOUT_MS)

  it('is a failure with its reason when the file cannot be read', async () => {
    useFakeNetwork()
    saveConfig({ defaultLocale: 'tr', defaultDraftEngine: 'local' })
    const page = await openPage(await startServer())
    const file = await page.upload()
    writeFileSync(join(visibleDir(), file.name), 'msgid "a\nbroken')
    const job = await page.start({ kind: 'translate', fileId: file.id, mode: 'pending' })
    const stream = follow(page, job.id)
    await stream.until('exit')
    stream.close()
    expect((await page.get<RunDetail>(`/api/runs/${job.id}`)).job.state).toBe('failed')
    expect(stream.events.some(({ event }) => event.type === 'error' && event.message !== '')).toBe(true)
    await isGone(job.pid)
  }, TIMEOUT_MS)
})
