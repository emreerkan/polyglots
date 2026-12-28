import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { saveConfig } from '../../../../src/config.js'
import type { FileInfo } from '../../../../src/serve/api-types.js'
import { fakeJobs, fakeServices, startApi, type Api, type FakeJobs } from '../../services.js'

let folder: string
let jobs: FakeJobs
let api: Api

beforeEach(async () => {
  vi.stubEnv('DEEPL_API_KEY', 'k')
  vi.stubEnv('OPENAI_API_KEY', '')
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'polyglots-translate-')))
  saveConfig({ fetchDir: folder })
  jobs = fakeJobs()
  api = await startApi(fakeServices({ jobs }))
})
afterEach(async () => {
  await api.server.close()
  rmSync(folder, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

async function idOf(name: string): Promise<string> {
  writeFileSync(join(folder, name), 'x')
  return ((await api.get('/api/files')).value as FileInfo[]).find((file) => file.name === name)!.id
}
const start = async (body: object) => api.post('/api/runs', { kind: 'translate', ...body })
const args = () => jobs.started.map((job) => job.args)

it('translates a file by its id, with the choices that were made', async () => {
  const [a, b, c] = [await idOf('a.po'), await idOf('b.po'), await idOf('c.po')]
  expect((await start({ fileId: a, mode: 'pending' })).value).toMatchObject({ kind: 'translate', title: 'a.po', files: [{ id: a }] })
  await start({ fileId: b, mode: 'all', engine: 'none', fresh: true })
  await start({ fileId: c, mode: 'pending', engine: 'deepl', fresh: false })
  // --yes, since nobody is there to be asked: the page has asked.
  expect(args()).toEqual([[join(folder, 'a.po')], [join(folder, 'b.po'), '--all', '--yes', '--draft-engine', 'none', '--fresh'], [join(folder, 'c.po'), '--draft-engine', 'deepl']])
})

it('takes nothing but an id and the words of a closed set', async () => {
  const fileId = await idOf('a.po')
  for (const body of [{}, { mode: 'some' }, { mode: '--all' }, { mode: 'pending', engine: '--yes' }, { mode: 'pending', engine: 'constructor' }, { mode: 'pending', fresh: '--debug' }]) {
    expect([body, (await start({ fileId, ...body })).status]).toEqual([body, 400])
  }
  expect((await start({ fileId: join(folder, 'a.po'), mode: 'pending' })).status).toBe(404)
  await start({ fileId, mode: 'pending', args: ['--debug'], locale: '--x' })
  expect(args()).toEqual([[join(folder, 'a.po')]])
})

it('refuses an engine that is not set up, the one of the settings too, and names no command', async () => {
  const fileId = await idOf('a.po')
  const asked = await start({ fileId, mode: 'pending', engine: 'openai' })
  expect([asked.status, asked.value.message]).toEqual([409, expect.stringContaining('OpenAI needs an API key')])
  saveConfig({ fetchDir: folder, defaultDraftEngine: 'openai' })
  expect((await start({ fileId, mode: 'pending' })).status).toBe(409)
  expect(asked.value.message).not.toContain('polyglots')
  expect(jobs.started).toEqual([])
})

// It writes into the file itself.
it('does not start on a file that a review reads or writes', async () => {
  const [a, result] = [await idOf('a.po'), await idOf('A-Repaired.po')]
  await api.post('/api/runs', { kind: 'review', fileId: a })
  expect((await start({ fileId: a, mode: 'pending' })).status).toBe(409)
  // One file with what the review writes, on the disk of most Macs (N-64).
  expect((await start({ fileId: result, mode: 'pending' })).status).toBe(409)
})

it('translates only a .po file', async () => {
  writeFileSync(join(folder, 'a.pot'), 'x')
  const services = fakeServices({ jobs })
  const { id } = services.files.issue(join(folder, 'a.pot'))
  const { translate } = await import('../../../../src/serve/api/run-kinds/translate.js')
  await expect(translate({ fileId: id, mode: 'pending' }, services)).rejects.toThrow('Only a .po file')
})

it('refuses a local model that is not chosen', async () => {
  saveConfig({ fetchDir: folder, localServerKind: 'openai-compatible' })
  const { status, value } = await start({ fileId: await idOf('a.po'), mode: 'pending', engine: 'local' })
  expect([status, value.message]).toEqual([409, expect.stringContaining('No local model is chosen')])
})

it.each([['missing', 409], ['unreachable', 200]] as const)('with a local model that is %s answers %i', async (state, status) => {
  await api.server.close()
  api = await startApi(fakeServices({ jobs, checkLocalModel: async (target) => ({ ...target, state, message: 'Run: ollama serve' }) }))
  const answer = await start({ fileId: await idOf('a.po'), mode: 'pending', engine: 'local' })
  expect(answer.status).toBe(status)
  // The memory and the drafts of before can be all it takes, or the program is
  // only slow to answer. The run says so itself when it needs it in vain.
  expect(args()).toEqual(status === 200 ? [[join(folder, 'a.po'), '--draft-engine', 'local']] : [])
  if (status === 409) expect(answer.value.message).toContain('does not have the model')
})
