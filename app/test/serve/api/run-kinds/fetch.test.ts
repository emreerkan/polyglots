import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveConfig, unsetConfig } from '../../../../src/config.js'
import type { FileInfo, ProjectInfo } from '../../../../src/serve/api-types.js'
import { fakeJobs, fakeServices, startApi, type Api, type FakeJobs } from '../../services.js'

let folder: string
let jobs: FakeJobs
let api: Api

beforeEach(async () => {
  vi.stubEnv('DEEPL_API_KEY', 'k')
  vi.stubEnv('OPENAI_API_KEY', '')
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'polyglots-fetch-')))
  saveConfig({ fetchDir: folder, defaultLocale: 'tr' })
  jobs = fakeJobs()
  api = await startApi(fakeServices({ jobs }))
})
afterEach(async () => {
  await api.server.close()
  rmSync(folder, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

const idsOf = async (...lines: string[]): Promise<string[]> => ((await api.post('/api/projects', { text: lines.join('\n') })).value.projects as ProjectInfo[]).map((p) => p.id)
const start = async (body: object) => api.post('/api/runs', { kind: 'fetch', ...body })
const args = () => jobs.started.map((job) => job.args)
const endAll = () => jobs.list().forEach(({ id }) => jobs.change(id, { state: 'done', endedAt: 1 }))

it('fetches projects by their ids, in the folder for the files, with the choices that were made', async () => {
  const projectIds = await idsOf('https://translate.wordpress.org/locale/de/default/wp-plugins/woocommerce/', 'astra')
  expect((await start({ projectIds, get: 'waiting' })).value).toMatchObject({ kind: 'fetch', title: 'wp-plugins/woocommerce and 1 more' })
  endAll()
  await start({ projectIds: [projectIds[1]], get: 'waiting', noAi: true, fresh: true, readme: false, parallel: 3 })
  endAll()
  await start({ projectIds: [projectIds[1]], get: 'untranslated', engine: 'deepl', readme: true, parallel: 1 })
  expect(args()).toEqual([
    ['wp-plugins/woocommerce', 'astra', '--get', 'waiting'],
    ['astra', '--get', 'waiting', '--no-readme', '--fresh', '--no-ai', '--parallel', '3'],
    ['astra', '--get', 'untranslated', '--draft-engine', 'deepl'],
  ])
  expect(jobs.started.map(({ title, cwd }) => [title, cwd])).toEqual([['wp-plugins/woocommerce and 1 more', folder], ['astra', folder], ['astra', folder]])
})

it('takes nothing but ids and the words of a closed set', async () => {
  const projectIds = await idsOf('astra')
  for (const body of [{}, { get: 'all' }, { get: '--force' }, ...[{ readme: 'no' }, { fresh: 1 }, { noAi: '--x' }, { parallel: 0 }, { parallel: 9 }, { parallel: 1.5 }, { parallel: '2' }].map((one) => ({ get: 'waiting', ...one })), { get: 'untranslated', engine: '--force' }]) {
    expect([body, (await start({ projectIds, ...body })).status]).toEqual([body, 400])
  }
  expect((await start({ projectIds: ['astra'], get: 'waiting' })).status).toBe(404)
  expect((await start({ projectIds: [], get: 'waiting' })).status).toBe(400)
  await start({ projectIds, get: 'waiting', args: ['--force'], outDir: '/tmp', locale: 'de' })
  expect(args()).toEqual([['astra', '--get', 'waiting']])
})

it('refuses before the start what the run would refuse: no locale, or an engine with no key', async () => {
  const projectIds = await idsOf('astra')
  expect((await start({ projectIds, get: 'untranslated', engine: 'openai' })).value.message).toContain('OpenAI needs an API key')
  // Which nobody asks when the strings are reviewed.
  saveConfig({ fetchDir: folder, defaultLocale: 'tr', defaultDraftEngine: 'openai' })
  expect((await start({ projectIds, get: 'waiting' })).status).toBe(200)
  endAll()
  unsetConfig('defaultLocale')
  expect(await start({ projectIds, get: 'waiting' })).toMatchObject({ status: 409, value: { message: expect.stringContaining('locale') } })
})

// A second fetch would replace the file that the first one reviews.
it('holds the files it is going to write from every other run', async () => {
  const [plugin, theme, bare, core] = await idsOf('wp-plugins/koji', 'wp-themes/koji', 'koji', 'wp/dev/admin')
  expect((await start({ projectIds: [plugin], get: 'waiting' })).status).toBe(200)
  const second = await start({ projectIds: [plugin], get: 'waiting' })
  expect([second.status, second.value.message]).toEqual([409, expect.stringContaining('wp-plugins-koji')])
  expect((await start({ projectIds: [bare], get: 'waiting' })).status).toBe(409)
  expect((await start({ projectIds: [theme], get: 'waiting' })).status).toBe(200)
  // Other strings, in another file.
  expect((await start({ projectIds: [plugin], get: 'untranslated' })).status).toBe(200)

  writeFileSync(join(folder, 'wp-dev-admin-tr.po'), 'x')
  const file = ((await api.get('/api/files')).value as FileInfo[])[0]!
  expect((await api.post('/api/runs', { kind: 'review', fileId: file.id })).status).toBe(200)
  expect((await start({ projectIds: [core], get: 'waiting' })).status).toBe(409)
})

// Windows has no such folder.
it.skipIf(process.platform === 'win32')('names the file that is taken, also in a folder with a * in its name', async () => {
  const odd = join(folder, 'my * work')
  mkdirSync(odd)
  saveConfig({ fetchDir: odd, defaultLocale: 'tr' })
  const projectIds = await idsOf('wp-themes/koji')
  expect((await start({ projectIds, get: 'waiting' })).status).toBe(200)
  expect(await start({ projectIds, get: 'waiting' })).toMatchObject({ status: 409, value: { message: expect.stringContaining('wp-themes-koji-tr.po') } })
})

// Only the lookup names the parts of a release, so all that can be one is held.
describe('a release of WordPress, which brings its parts', () => {
  const file = async (name: string): Promise<string> => {
    writeFileSync(join(folder, name), 'x')
    return ((await api.get('/api/files')).value as FileInfo[]).find((one) => one.name === name)!.id
  }
  const status = async (projectId: string | undefined, get = 'waiting') => (await start({ projectIds: [projectId], get })).status

  it('is not fetched beside one of its parts, in either order, and two parts are', async () => {
    const [release, part, deep, other, next] = await idsOf('wp/dev', 'wp/dev/admin', 'wp/dev/admin/network', 'wp/dev/cc', 'wp/6.8')
    expect(await status(release)).toBe(200)
    expect([await status(part), await status(deep), await status(release)]).toEqual([409, 409, 409])
    expect(await status(next)).toBe(200)
    // Other files.
    expect(await status(part, 'untranslated')).toBe(200)
    endAll()
    expect([await status(part), await status(other)]).toEqual([200, 200])
    const refused = await start({ projectIds: [release], get: 'waiting' })
    expect([refused.status, refused.value.message]).toEqual([409, expect.stringContaining('wp/dev/admin')])
    // No pattern is a name to a reader.
    expect(refused.value.message).not.toContain('*')
  })

  it('has every file of its parts held from a review, and one that is reviewed keeps it from starting', async () => {
    const [release] = await idsOf('wp/dev')
    const [part, result, own, elsewhere] = [await file('wp-dev-admin-tr.po'), await file('wp-dev-cc-tr-repaired.po'), await file('wp-dev-tr.po'), await file('wp-6.8-admin-tr.po')]
    const review = async (fileId: string) => (await api.post('/api/runs', { kind: 'review', fileId })).status
    expect(await status(release)).toBe(200)
    expect([await review(part), await review(result), await review(own), await review(elsewhere)]).toEqual([409, 409, 409, 200])
    endAll()
    expect(await review(part)).toBe(200)
    expect(await status(release)).toBe(409)
  })
})

it('holds every branch of a plugin, and what a review of each writes', async () => {
  const [plugin] = await idsOf('wp-plugins/koji')
  await start({ projectIds: [plugin], get: 'waiting' })
  for (const branch of ['dev', 'stable', 'dev-readme', 'stable-readme']) {
    for (const end of ['', '-repaired', '-problems']) {
      const name = `wp-plugins-koji-${branch}-tr${end}.po`
      expect([name, jobs.holderOf(join(folder, name))?.id]).toEqual([name, 'job1'])
    }
  }
})

it('asks for the rules alone only where something is reviewed', async () => {
  const projectIds = await idsOf('astra')
  await start({ projectIds, get: 'untranslated', engine: 'none', noAi: true })
  expect(args()[0]).not.toContain('--no-ai')
})

// The strings are others than those that wait, and so are the files.
it('reviews approved strings again, in files of their own', async () => {
  const [plugin] = await idsOf('wp-plugins/koji/dev')
  expect((await start({ projectIds: [plugin], get: 'waiting' })).status).toBe(200)
  expect((await start({ projectIds: [plugin], get: 'approved', noAi: true, engine: 'openai' })).status).toBe(200)
  expect(args()[1]).toEqual(['wp-plugins/koji/dev', '--get', 'approved', '--no-ai'])
  for (const end of ['', '-repaired', '-problems']) {
    const name = `wp-plugins-koji-dev-tr-approved${end}.po`
    expect([name, jobs.holderOf(join(folder, name))?.id]).toEqual([name, 'job2'])
  }
  expect((await start({ projectIds: [plugin], get: 'approved' })).status).toBe(409)
})

it('takes no more than a hundred projects', async () => {
  const lines = (from: number, n: number) => Array.from({ length: n }, (_, i) => `p${from + i}`)
  const projectIds = [...(await idsOf(...lines(0, 60))), ...(await idsOf(...lines(60, 41)))]
  expect((await start({ projectIds, get: 'waiting' })).status).toBe(400)
  expect((await start({ projectIds: projectIds.slice(1), get: 'waiting' })).status).toBe(200)
})
