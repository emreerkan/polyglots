import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { samplePo } from '../integration/helpers.js'
import { EXPORT, follow, heldAgent, isGone, openPage, posix, startServer, TIMEOUT_MS, trackRun, useFullServer } from '../serve/full-server.js'
import { useFakeNetwork } from '../serve/fake-network.js'
import { own, send } from '../serve/helpers.js'
import { fakeRuns } from '../web/fake-runs.js'

// The tests of the page talk to test/web/fake-runs.ts, and pass whatever it
// answers. So one set of requests goes to the server and to the fake, and the
// two must answer each with the same status and the same shape. Add yours when
// you give the fake a route, or when the server refuses something new.

useFullServer()
afterEach(() => vi.unstubAllGlobals())

type Ask = (method: string, path: string, body?: unknown) => Promise<{ status: number; value: unknown }>

/**
 * A value with its kinds in the place of what it says. A list is what its
 * first one is, since how many there are is the test's own doing.
 */
function shapeOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.length === 0 ? [] : [shapeOf(value[0])]
  if (typeof value !== 'object' || value === null) return typeof value
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, one]) => [name, shapeOf(one)]))
}

/** What the page asks for, in the order a review goes. `end` has the review end with a result. */
async function answersOf(ask: Ask, end: (id: string) => Promise<void>): Promise<Array<[string, number, unknown]>> {
  const answers: Array<[string, number, unknown]> = []
  const note = async (what: string, method: string, path: string, body?: unknown): Promise<unknown> => {
    const { status, value } = await ask(method, path, body)
    // A refusal by its words: the page shows them, and its tests look for them.
    answers.push([what, status, status === 200 ? shapeOf(value) : value])
    return value
  }
  await note('what the shell asks for', 'GET', '/api/system/info')
  await note('no file yet', 'GET', '/api/files')
  const file = (await note('an upload', 'POST', `/api/files?name=${EXPORT}`)) as { id: string; name: string }
  await note('the files', 'GET', '/api/files')
  await note('a file that is not there', 'GET', '/api/files/nope')
  // As the page asks: the server reads the file, and says until then that it does.
  while (((await ask('GET', `/api/files/${file.id}/strings`)).value as { state: string }).state === 'checking') await new Promise((resolve) => setTimeout(resolve, 50))
  await note('how the file stands', 'GET', `/api/files/${file.id}/strings`)
  await note('how one that is not there stands', 'GET', '/api/files/nope/strings')
  await note('a path that is not there', 'GET', '/api/nope')
  await note('a kind that is not there', 'POST', '/api/runs', { kind: 'nope' })
  await note('the draft engines', 'GET', '/api/draft-engines')
  await note('a translate of nothing said', 'POST', '/api/runs', { kind: 'translate' })
  await note('a translate with an engine that has no key', 'POST', '/api/runs', { kind: 'translate', fileId: file.id, mode: 'pending', engine: 'openai' })
  await note('a translate of a file that is not there', 'POST', '/api/runs', { kind: 'translate', fileId: 'nope', mode: 'pending', engine: 'none' })
  await note('a fetch of nothing said', 'POST', '/api/runs', { kind: 'fetch' })
  await note('a fetch of no project', 'POST', '/api/runs', { kind: 'fetch', get: 'waiting', projectIds: [] })
  await note('a fetch of a project that is not there', 'POST', '/api/runs', { kind: 'fetch', get: 'waiting', projectIds: ['nope'] })
  // None of these asks WordPress.org: two letters are no search.
  await note('a text that is no search', 'GET', '/api/projects/search?text=wo')
  await note('no project', 'POST', '/api/projects', { text: ' ' })
  const added = (await note('a project, and a line that is none', 'POST', '/api/projects', { text: 'wp-themes/koji\nyoast seo' })) as { projects: Array<{ id: string }> }
  await note('a check of a project that is not there', 'POST', '/api/projects/check', { get: 'waiting', projectIds: ['nope'] })
  await note('a fetch of strings of no kind', 'POST', '/api/runs', { kind: 'fetch', get: 'all', projectIds: [added.projects[0]!.id] })
  await note('a fetch with an engine that has no key', 'POST', '/api/runs', { kind: 'fetch', get: 'untranslated', engine: 'openai', projectIds: [added.projects[0]!.id] })
  await note('a review of a file that is not there', 'POST', '/api/runs', { kind: 'review', fileId: 'nope' })
  const { id } = (await note('a review', 'POST', '/api/runs', { kind: 'review', fileId: file.id })) as { id: string }
  await note('a review of the same file', 'POST', '/api/runs', { kind: 'review', fileId: file.id })
  await note('the runs', 'GET', '/api/runs')
  await note('a reply before there is a result', 'GET', `/api/runs/${id}/reply`)
  await note('the replies before there is a result', 'GET', `/api/runs/${id}/replies`)
  await note('one of them before there is a result', 'GET', `/api/runs/${id}/reply?unit=x`)
  await note('a translate of the file that is reviewed', 'POST', '/api/runs', { kind: 'translate', fileId: file.id, mode: 'pending', engine: 'none' })
  // WordPress.org is a stand-in for the run, which is a 404 for all it asks.
  const fetching = { kind: 'fetch', get: 'waiting', noAi: true, projectIds: [added.projects[0]!.id] }
  await note('a fetch', 'POST', '/api/runs', fetching)
  await note('a fetch of the same project', 'POST', '/api/runs', fetching)
  await note('a word that is not one', 'POST', `/api/runs/${id}/control`, { word: 'nope' })
  await note('a pause', 'POST', `/api/runs/${id}/control`, { word: 'pause' })
  await note('going on', 'POST', `/api/runs/${id}/control`, { word: 'resume' })
  await end(id)
  const { job, events } = (await ask('GET', `/api/runs/${id}`)).value as { job: { state: string }; events: Array<{ event: { type: string } }> }
  // Of the events only that each has its number and its time: what they say is
  // the tests' own.
  answers.push(['the run that has ended', 200, [job.state, shapeOf(job), Object.keys(events[0]!).sort(), 't' in events[0]!.event]])
  await note('its files', 'GET', `/api/runs/${id}/files`)
  await note('its reply', 'GET', `/api/runs/${id}/reply`)
  await note('the replies of a run over one file', 'GET', `/api/runs/${id}/replies`)
  await note('the reply of a project that has none', 'GET', `/api/runs/${id}/reply?unit=nope`)
  await note('whether there is something to report', 'GET', `/api/runs/${id}/report`)
  await note('a word to a run that has ended', 'POST', `/api/runs/${id}/control`, { word: 'stop' })
  await note('a run that is not there', 'GET', '/api/runs/nope')
  await note('the report of a run that is not there', 'GET', '/api/runs/nope/report')
  await note('a part of a run that is not there', 'GET', `/api/runs/${id}/nope`)
  return answers
}

async function fromServer(): Promise<Array<[string, number, unknown]>> {
  // As the fake has them, whatever this computer has.
  vi.stubEnv('DEEPL_API_KEY', 'k')
  vi.stubEnv('OPENAI_API_KEY', '')
  const agent = heldAgent()
  useFakeNetwork()
  const page = await openPage(await startServer())
  const headers = { ...own(page.port), 'x-polyglots-session': page.token }
  const pids: number[] = []
  const answers = await answersOf(
    async (method, path, body) => {
      if (method === 'POST' && path.startsWith('/api/files?')) return { status: 200, value: await page.upload() }
      const res = await send(page.port, path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      const value: unknown = JSON.parse(res.body)
      if (path === '/api/runs' && method === 'POST' && res.status === 200) {
        pids.push((value as { pid: number }).pid)
        trackRun(pids.at(-1)!)
      }
      return { status: res.status, value }
    },
    async (id) => {
      const stream = follow(page, id)
      agent.may('all')
      await stream.until('exit')
      stream.close()
    },
  )
  for (const pid of pids) await isGone(pid)
  return answers
}

async function fromFake(): Promise<Array<[string, number, unknown]>> {
  const fake = fakeRuns()
  fake.reply = () => ({ message: 'm', reply: 'r', templates: ['approved'], template: 'approved' })
  return answersOf(
    async (method, path, body) => {
      const isUpload = path.startsWith('/api/files?')
      const res = await fetch(path, {
        method,
        headers: { 'content-type': isUpload ? 'application/octet-stream' : 'application/json' },
        ...(isUpload ? { body: readFileSync(samplePo) } : body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: res.status, value: await res.json() }
    },
    async (id) => {
      fake.results.set(id, [{ ...fake.files[0]!, id: 'r1', name: 'a-repaired.po', isReviewOutput: true }])
      fake.emit(id, { type: 'run', id: 7 })
      fake.emit(id, { type: 'done' })
      fake.change(id, { state: 'done', endedAt: Date.now() })
    },
  )
}

describe.skipIf(!posix)('the fake that the tests of the page talk to', () => {
  it('answers and refuses as the server does', async () => {
    const real = await fromServer()
    expect(real.length).toBeGreaterThan(20)
    expect(await fromFake()).toEqual(real)
  }, TIMEOUT_MS)
})
