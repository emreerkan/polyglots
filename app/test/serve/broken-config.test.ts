import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { saveConfig } from '../../src/config.js'
import { configFile, visibleDir } from '../../src/paths.js'
import type { FileInfo } from '../../src/serve/api-types.js'
import { defaultServices } from '../../src/serve/services.js'
import { createSessions } from '../../src/serve/session.js'
import { reviewSummaryOf } from '../tui/helpers.js'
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
  api = await startApi(defaultServices({ jobs, sessions: createSessions(Buffer.alloc(32, 3)), onError }), onError)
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
