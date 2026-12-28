import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { liveAgents } from '../../src/agent/children.js'
import { saveConfig } from '../../src/config.js'
import { planTmFetch, type TmFetchProgress } from '../../src/commands/tm-fetch.js'
import { dataClient } from '../../src/data/download.js'
import { problemOf } from '../../src/serve/api/setup-works.js'
import { fetchMemoryApart } from '../../src/serve/fetch-memory.js'
import { memoryCount } from '../../src/tui/setup.js'
import { loadTuiState, markMemoryUnfinished, saveTuiState } from '../../src/tui/state.js'
import { bytes, serve, type TestServer } from '../data/server.js'
import { manifestWith, tmEntry } from '../tui/helpers.js'
import { startServer, useFullServer } from './full-server.js'
import { fakeServices, startApi } from './services.js'

// The published memory, read by a process of its own against a real site and
// the real database.

const N = 12_000
let site: TestServer
let isThere: boolean

useFullServer()
beforeEach(async () => {
  isThere = true
  const xml = Buffer.from(`<tmx version="1.4"><header srclang="en"/><body>${Array.from({ length: N }, (_, i) => `<tu><tuv xml:lang="en"><seg>Save ${i}</seg></tuv><tuv xml:lang="tr-TR"><seg>Kaydet ${i}</seg></tuv></tu>`).join('')}</body></tmx>`)
  const gz = gzipSync(xml)
  site = await serve({
    '/index.json': (req, res) => bytes(JSON.stringify(manifestWith({ tm: [tmEntry({ url: site.url('/tr.gz'), bytes: gz.length, bytesUncompressed: xml.length, sha512: createHash('sha512').update(gz).digest('hex'), units: N })] })))(req, res),
    '/tr.gz': (req, res) => (isThere ? bytes(gz)(req, res) : void res.writeHead(503).end()),
  })
  vi.stubEnv('POLYGLOTS_DATA_URL', site.url('/index.json'))
})
afterEach(() => site.close())

it('gives what the fetch itself gives, and how far it is, from a process of its own', async () => {
  const seen: TmFetchProgress[] = []
  let atOnce = 0
  const result = await fetchMemoryApart(await planTmFetch('tr', dataClient), dataClient, { onProgress: (now) => { seen.push(now); atOnce = Math.max(atOnce, liveAgents()) } })
  expect(result).toMatchObject({ units: N, added: N, present: 0, projects: 1 })
  expect(seen).toEqual([{ phase: 'downloading' }, ...[5000, 10_000, N].map((done) => ({ phase: 'importing', done, total: N }))])
  expect([atOnce, memoryCount('tr')]).toEqual([1, N])
})

// Both write to one database, from two processes.
it('goes beside the saves of the glossary editor, and neither loses anything', async () => {
  saveConfig({ defaultLocale: 'tr' })
  const services = fakeServices({ glossaryCount: () => 1 })
  const api = await startApi(services)
  try {
    const before = (await api.get('/api/glossary')).value.rows.length as number
    let isOver = false
    const fetching = fetchMemoryApart(await planTmFetch('tr', dataClient), dataClient).finally(() => (isOver = true))
    const answers: number[] = []
    let saved = 0
    while (!isOver) {
      const { stamp } = (await api.get('/api/glossary')).value
      const { status } = await api.post('/api/glossary/save', { locale: 'tr', stamp, diff: { added: [{ term: `t${saved}`, pos: 'noun', translation: 'x', notes: '' }], changed: [], deleted: [] } })
      answers.push(status)
      if (status === 200) saved += 1
    }
    expect(await fetching).toMatchObject({ units: N, added: N })
    // 503 is a save to be sent again; nothing else may come of it.
    expect(answers.filter((status) => status !== 200 && status !== 503)).toEqual([])
    expect(saved).toBeGreaterThan(3)
    expect([(await api.get('/api/glossary')).value.rows.length, memoryCount('tr')]).toEqual([before + saved, N])
  } finally {
    await api.server.close()
  }
})

it('names what went wrong as the fetch does', async () => {
  isThere = false
  const failed = await fetchMemoryApart(await planTmFetch('tr', dataClient), dataClient).catch((err: unknown) => err)
  expect(problemOf(failed)).toBe('no-answer')
})

it('ends with the signal, and writes nothing after it', async () => {
  const stop = new AbortController()
  await expect(fetchMemoryApart(await planTmFetch('tr', dataClient), dataClient, { signal: stop.signal, onProgress: () => stop.abort() })).rejects.toThrow()
  await vi.waitFor(() => expect(liveAgents()).toBe(0))
  expect(memoryCount('tr') ?? 0).toBe(0)
})

it('is finished by the next start of the server, where one has broken off', async () => {
  saveConfig({ defaultLocale: 'tr' })
  saveTuiState(markMemoryUnfinished(loadTuiState(), 'tr', true))
  await startServer()
  await vi.waitFor(() => expect(memoryCount('tr')).toBe(N), { timeout: 15_000 })
  await vi.waitFor(() => expect(loadTuiState().wizard.locales.tr).not.toHaveProperty('memoryUnfinished'))
})
