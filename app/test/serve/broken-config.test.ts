import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { saveConfig } from '../../src/config.js'
import { configFile, visibleDir } from '../../src/paths.js'
import type { FileInfo } from '../../src/serve/api-types.js'
import { routes } from '../../src/serve/api/index.js'
import { defaultServices } from '../../src/serve/services.js'
import { createSessions } from '../../src/serve/session.js'
import { agentStatus, reviewSummaryOf } from '../tui/helpers.js'
import { own, send } from './helpers.js'
import { fakeJobs, startApi, type Api } from './services.js'

let api: Api
afterEach(() => api.server.close())

// Node quotes the file in what it says of broken JSON. With the services of the
// real server, since it is they that read the config for the folder.
it.each([
  ['broken', '{"DEEPL_API_KEY": sk-secret-abcdef}'],
  ['with a value that cannot be', '{"batchSize": "sk-secret-abcdef"}'],
])('says of a config that is %s only where it is, on the routes of the files and the runs', async (_what, content) => {
  saveConfig({ defaultLocale: 'tr' })
  mkdirSync(visibleDir(), { recursive: true })
  writeFileSync(join(visibleDir(), 'a.po'), 'msgid ""\n')
  const jobs = fakeJobs()
  const errors: string[] = []
  const onError = (err: Error): void => void errors.push(`${err.stack} ${String(err.cause)}`)
  api = await startApi(defaultServices({ jobs, sessions: createSessions(Buffer.alloc(32, 3)), onError, startInstalled: () => Promise.reject(new Error('not here')) }), onError)
  const [file] = (await api.get('/api/files')).value as FileInfo[]
  const summary = { ...reviewSummaryOf(join(visibleDir(), 'a.po')), locale: 'tr' }
  jobs.put({ id: 'r', state: 'done', endedAt: 2 }, [{ type: 'done', summary }], [join(visibleDir(), 'a.po')])
  expect((await api.get('/api/runs/r/reply')).status).toBe(200)

  writeFileSync(configFile(), content)
  const headers = { ...own(api.port), ...api.headers }
  for (const [method, path, body, type] of [
    ['POST', '/api/files?name=b.po', 'msgid ""\n', 'application/octet-stream'], ['GET', '/api/files'], ['GET', `/api/files/${file!.id}`], ['POST', `/api/files/${file!.id}/reveal`, '{}'],
    ['POST', '/api/runs', JSON.stringify({ kind: 'review', fileId: file!.id })], ['GET', '/api/runs/r/files'], ['GET', '/api/runs/r/reply'],
  ] as const) {
    const res = await send(api.port, path, { method, headers: { ...headers, ...(type === undefined ? {} : { 'content-type': type }) }, ...(body === undefined ? {} : { body }) })
    expect([method, path, res.status, res.body]).toEqual([method, path, 409, JSON.stringify({ message: `The file with your settings has a mistake in it: ${configFile()}` })])
  }
  expect(errors).toEqual([])
  expect(jobs.started).toEqual([])
})

// Every route there is, so that one that is added later is held to it too. The
// words of loadConfig have the value in them, and those of a save as well.
it.each([
  ['broken', '{"DEEPL_API_KEY": sk-secret-abcdef}'],
  ['with a value that cannot be', '{"batchSize": "sk-secret-abcdef", "localServerKind": "sk-secret-abcdef"}'],
  ['no object', '["sk-secret-abcdef"]'],
])('has nothing of a config that is %s in the answer of any route, nor in what the server is told', async (_what, content) => {
  saveConfig({ defaultLocale: 'tr' })
  mkdirSync(visibleDir(), { recursive: true })
  writeFileSync(join(visibleDir(), 'a.po'), 'msgid ""\n')
  const errors: string[] = []
  const onError = (err: Error): void => void errors.push(`${err.stack} ${String(err.cause)}`)
  const jobs = fakeJobs()
  jobs.put({ id: 'r', kind: 'fetch', state: 'done', endedAt: 2 }, [{ type: 'done', summary: { ...reviewSummaryOf(join(visibleDir(), 'a.po')), locale: 'tr' } }], [join(visibleDir(), 'a.po')])
  // Nothing on this computer is asked, and nothing outside it.
  const services = {
    ...defaultServices({ jobs, sessions: createSessions(Buffer.alloc(32, 3)), onError, startInstalled: () => Promise.reject(new Error('not here')) }),
    discoverAgents: async () => [agentStatus('claude')],
    connectAgent: async () => ({ state: 'connected' }) as never,
    showInFolder: async () => true,
  }
  api = await startApi(services, onError, { index: Buffer.from('the page'), get: (path) => (path === '/embed/stats/index.html' ? { body: Buffer.from('the statistics'), type: 'text/html; charset=utf-8' } : undefined) })
  const [file] = (await api.get('/api/files')).value as FileInfo[]
  const { projects: [project] } = (await api.post('/api/projects', { text: 'wp-plugins/akismet' })).value

  writeFileSync(configFile(), content)
  const bodies: Record<string, unknown[]> = {
    'POST /api/runs': [
      { kind: 'review', fileId: file!.id }, { kind: 'translate', fileId: file!.id, mode: 'all' }, { kind: 'translate', fileId: file!.id, mode: 'all', engine: 'local' },
      { kind: 'fetch', projectIds: [project.id], get: 'waiting' }, { kind: 'fetch', projectIds: [project.id], get: 'untranslated', engine: 'local' },
    ],
    'POST /api/projects/check': [{ projectIds: [project.id], get: 'waiting' }],
    'PUT /api/locale': [{ locale: 'tr' }],
    'PUT /api/settings': [{ debug: true }],
    'PUT /api/settings/keys/:name': [{ value: 'x' }],
    'POST /api/settings/reveal': [{ folder: 'files' }],
    'PUT /api/setup/reviewer': [{ reviewer: 'claude' }],
    'POST /api/setup/reviewers/connect': [{ reviewer: 'claude', install: true }],
    'PUT /api/setup/drafts': [{ engine: 'none' }],
    'PUT /api/setup/key': [{ engine: 'deepl', key: 'x' }],
    'PUT /api/setup/usage': [{ share: true }],
    'POST /api/setup/skip': [{ step: 'keys' }, { step: 'memory' }],
    'POST /api/setup/glossary': [{ from: 'wporg' }, { from: 'file', fileId: file!.id }],
    'POST /api/setup/memory': [{ from: 'published' }, { from: 'file', fileId: file!.id }],
  }
  const params: Record<string, string> = { '/api/files/': file!.id, '/api/runs/': 'r', '/api/settings/keys/': 'DEEPL_API_KEY', '/api/settings/templates/': 'approved' }
  const answers: Array<[route: string, status: number, body: string, headers: string]> = []
  // The stream goes on beside the rest, and hears what the others tell.
  const leaving = new AbortController()
  const streams = await Promise.all(['/api/events'].map(async (path) => {
    const res = await fetch(`http://127.0.0.1:${api.port}${path}`, { headers: api.headers, signal: leaving.signal })
    const stream = { path, status: res.status, headers: JSON.stringify([...res.headers]), heard: '' }
    void (async () => {
      for await (const chunk of res.body!) stream.heard += Buffer.from(chunk).toString()
    })().catch(() => {})
    return stream
  }))
  // The stop is for another process. The reset makes an end of what is looked
  // at here, and comes last.
  for (const { method, path } of routes.filter((route) => route.path !== '/api/events' && route.path !== '/api/settings/reset' && route.local !== true)) {
    const param = Object.entries(params).find(([start]) => path.startsWith(start))?.[1] ?? 'x'
    for (const body of bodies[`${method} ${path}`] ?? [{ locale: 'tr', text: 'x' }]) {
      const isUpload = method === 'POST' && path === '/api/files'
      const suffix = isUpload ? '?name=b.po' : method === 'DELETE' && path.includes('/templates/') ? '?locale=tr' : ''
      const res = await send(api.port, path.replace(/:\w+/, param) + suffix, {
        method, headers: { ...own(api.port), ...api.headers, ...(isUpload ? { 'content-type': 'application/octet-stream' } : {}) }, ...(method === 'POST' || method === 'PUT' ? { body: JSON.stringify(body) } : {}),
      })
      answers.push([`${method} ${path} ${JSON.stringify(body)}`, res.status, res.body, JSON.stringify(res.headers)])
    }
  }
  // What is still under way when its route has answered.
  await vi.waitFor(() => expect(services.busy.count()).toBe(0))
  for (const path of ['/api/setup/works', '/embed/stats/', '/']) {
    const res = await send(api.port, path, { headers: api.headers })
    expect([path, res.status]).toEqual([path, 200])
    answers.push([path, res.status, res.body, JSON.stringify(res.headers)])
  }
  services.changes.tell('settings')
  await vi.waitFor(() => streams.forEach(({ heard }) => expect(heard).toContain('"changed":"settings"')))
  leaving.abort()
  for (const { path, status, headers, heard } of streams) {
    expect([path, status, heard.split('\n')[0]]).toEqual([path, 200, ': polyglots'])
    answers.push([path, status, heard, headers])
  }
  expect(answers.length).toBeGreaterThan(50)
  // Node itself answers a request that it cannot read, with nothing in it: no
  // handler was asked then, and nothing is shown by it.
  expect(answers.filter(([, , body]) => body === '')).toEqual([])
  expect(answers.filter(([, status, ...said]) => status >= 500 || said.some((one) => /sk-|secret|abcdef|batchSize|localServerKind|JSON/.test(one)))).toEqual([])
  expect(errors).toEqual([])
  expect(jobs.started).toEqual([])
  expect((await api.get('/api/system/info')).value.problem).toBe(`The file with your settings has a mistake in it: ${configFile()}`)
  expect((await api.get('/api/setup')).value.problem).toBe(`The file with your settings has a mistake in it: ${configFile()}`)
  expect(readFileSync(configFile(), 'utf8')).toBe(content)
  const reset = await api.post('/api/settings/reset', {})
  expect([reset.status, reset.value.state]).toEqual([200, 'reset'])
  expect(reset.res.body).not.toMatch(/sk-|secret|abcdef/)
  expect(readFileSync(reset.value.copy, 'utf8')).toBe(content)
  expect((await api.get('/api/settings')).status).toBe(200)
})
