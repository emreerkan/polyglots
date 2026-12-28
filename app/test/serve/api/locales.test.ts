import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { loadConfig, saveConfig } from '../../../src/config.js'
import { configFile } from '../../../src/paths.js'
import type { LocalesAnswer } from '../../../src/serve/api-types.js'
import type { Services } from '../../../src/serve/services.js'
import { DEFAULT_TUI_STATE } from '../../../src/tui/state.js'
import { memoryTuiState } from '../../tui/helpers.js'
import { own, send } from '../helpers.js'
import { fakeServices, startApi, type Api } from '../services.js'

let api: Api
let services: Services
let told: string[]
beforeEach(async () => {
  services = fakeServices({ ...memoryTuiState(DEFAULT_TUI_STATE), localeConfigured: () => loadConfig().defaultLocale !== undefined })
  told = []
  services.changes.subscribe((what) => told.push(what))
  api = await startApi(services)
})
afterEach(() => api.server.close())

async function put(body: unknown) {
  const res = await send(api.port, '/api/locale', { method: 'PUT', headers: { ...own(api.port), ...api.headers }, body: JSON.stringify(body) })
  return { status: res.status, value: JSON.parse(res.body) as LocalesAnswer & { message: string } }
}

it('has every locale of translate.wordpress.org, by its code and its English name', async () => {
  const { locales, current, recent } = (await api.get('/api/locales')).value as LocalesAnswer
  expect(locales.length).toBeGreaterThan(200)
  expect(locales).toContainEqual({ id: 'tr', wp: 'tr_TR', name: 'Turkish' })
  expect(locales).toContainEqual({ id: 'nl/formal', wp: 'nl_NL_formal', name: 'Dutch (formal)' })
  expect(new Set(locales.map((l) => l.id)).size).toBe(locales.length)
  expect([current, recent]).toEqual([undefined, []])
})

it('makes one the own, writes it down as the terminal app does, and tells the pages', async () => {
  expect(await put({ locale: 'tr' })).toMatchObject({ status: 200, value: { current: 'tr', recent: ['tr'] } })
  expect(loadConfig().defaultLocale).toBe('tr')
  expect(new Set(told)).toEqual(new Set(['settings', 'setup']))
  expect((await put({ locale: 'nl/formal' })).value).toMatchObject({ current: 'nl/formal', recent: ['nl/formal', 'tr'] })
  const { wizard } = services.loadTuiState()
  expect(wizard.confirmed).toEqual(['locale'])
  expect(wizard.locales['nl/formal']).toMatchObject({ asked: true })
})

it('knows the one that was written by hand in another way', async () => {
  saveConfig({ defaultLocale: 'tr_TR' })
  expect((await api.get('/api/locales')).value).toMatchObject({ current: 'tr' })
})

// The refusal is of the save, which would quote the file: see src/serve/safe-config.ts.
it('changes nothing in a config that is broken, and says only where it is', async () => {
  mkdirSync(dirname(configFile()), { recursive: true })
  const broken = '{"batchSize": "sk-secret-abcdef"}'
  writeFileSync(configFile(), broken)
  const { status, value } = await put({ locale: 'tr' })
  expect([status, value.message]).toEqual([409, `The file with your settings has a mistake in it: ${configFile()}`])
  expect(readFileSync(configFile(), 'utf8')).toBe(broken)
  expect(told).toEqual([])
  // The list is there all the same.
  expect((await api.get('/api/locales')).status).toBe(200)
})

it.each([['--help'], ['tr_TR'], ['xx'], [''], [7], [null], [['tr']]])('refuses %j, which is no id of the list, and changes nothing', async (locale) => {
  expect((await put({ locale })).status).toBe(400)
  expect(loadConfig().defaultLocale).toBeUndefined()
  expect(told).toEqual([])
})
