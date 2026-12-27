import { request } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Resolution } from '../../../src/commands/fetch.js'
import type { ProjectResults, ProjectSearch } from '../../../src/commands/project-search.js'
import { saveConfig, saveSecret } from '../../../src/config.js'
import type { ProjectInfo } from '../../../src/serve/api-types.js'
import type { Services } from '../../../src/serve/services.js'
import type { FoundProject } from '../../../src/wporg/directory-search.js'
import type { ProjectRef } from '../../../src/wporg/projects.js'
import { fakeServices, startApi, type Api } from '../services.js'

const plugin = (slug: string, name: string, installs?: number): FoundProject => ({ path: `wp-plugins/${slug}`, type: 'wp-plugins', slug, name, ...(installs === undefined ? {} : { installs }) })
const nothing: ProjectResults = { listed: [], plugins: [], themes: [], failed: [] }

let api: Api
let services: Services
let search: ReturnType<typeof vi.fn<ProjectSearch['search']>>
let resolve: ReturnType<typeof vi.fn<Services['resolveProjects']>>

beforeEach(async () => {
  saveConfig({ defaultLocale: 'tr' })
  search = vi.fn<ProjectSearch['search']>(async () => nothing)
  resolve = vi.fn<Services['resolveProjects']>(async () => [])
  services = fakeServices({ projectSearch: { kept: () => undefined, search }, resolveProjects: resolve })
  api = await startApi(services)
})
afterEach(async () => {
  await api.server.close()
  vi.unstubAllEnvs()
})

const add = async (text: unknown) => api.post('/api/projects', { text })
const idsOf = async (text: string): Promise<string[]> => ((await add(text)).value.projects as ProjectInfo[]).map((p) => p.id)

describe('GET /api/projects/search', () => {
  it('gives what the terminal app shows, with an id for each', async () => {
    search.mockResolvedValue({ ...nothing, plugins: [plugin('woo-extra', 'Woo Extra'), plugin('woocommerce', 'WooCommerce', 7_000_000)], failed: ['themes'] })
    const { status, value } = await api.get('/api/projects/search?text=WooCommerce')
    expect(status).toBe(200)
    // The one whose slug was typed comes first.
    expect(value).toEqual({
      projects: [
        { id: expect.any(String), path: 'wp-plugins/woocommerce', kind: 'plugin', name: 'WooCommerce', installs: 7_000_000 },
        { id: expect.any(String), path: 'wp-plugins/woo-extra', kind: 'plugin', name: 'Woo Extra' },
      ],
      isListed: false,
      failed: ['themes'],
    })
    expect(search).toHaveBeenCalledWith('woocommerce', expect.any(AbortSignal))
  })

  it('leaves out what is chosen already, and says when that is what was typed', async () => {
    search.mockResolvedValue({ ...nothing, plugins: [plugin('woocommerce', 'WooCommerce'), plugin('woo-extra', 'Woo Extra')] })
    const [id] = await idsOf('wp-plugins/woocommerce')
    const { value } = await api.get(`/api/projects/search?text=woocommerce&chosen=${id},nope`)
    expect([value.projects.map((p: ProjectInfo) => p.path), value.isListed]).toEqual([['wp-plugins/woo-extra'], true])
  })

  // An address names its project already, and two letters name nothing.
  it.each(['wo', '', 'https://translate.wordpress.org/', 'wp/dev'])('asks nobody for %j', async (text) => {
    expect((await api.get(`/api/projects/search?text=${encodeURIComponent(text)}`)).value).toEqual({ projects: [], isListed: false, failed: [] })
    expect(search).not.toHaveBeenCalled()
  })

  it('gives an answer it has kept without a search', async () => {
    services.projectSearch.kept = () => ({ ...nothing, plugins: [plugin('koji', 'Koji')] })
    expect((await api.get('/api/projects/search?text=koji')).value.projects).toHaveLength(1)
    expect(search).not.toHaveBeenCalled()
  })

  it('is cancelled when the page does not wait for it', async () => {
    let signal: AbortSignal | undefined
    search.mockImplementation((_, given) => {
      signal = given
      return new Promise((_resolve, reject) => given.addEventListener('abort', () => reject(given.reason as Error)))
    })
    const req = request({ host: '127.0.0.1', port: api.port, path: '/api/projects/search?text=koji', headers: api.headers, agent: false })
    req.on('error', () => {})
    req.end()
    await vi.waitFor(() => expect(signal).toBeDefined())
    req.destroy()
    await vi.waitFor(() => expect(signal!.aborted).toBe(true))
  })
})

describe('POST /api/projects', () => {
  it('reads addresses, paths and names, one for each line, and gives each an id', async () => {
    const text = [
      'https://translate.wordpress.org/locale/tr/default/wp-plugins/woocommerce/',
      'https://translate.wordpress.org/projects/wp-plugins/akismet/dev/tr/default/?filters[status]=waiting',
      '', 'wp-themes/koji', 'wp/dev', 'meta/forums', 'apps/android', 'astra', 'wp-plugins/woocommerce',
    ].join('\n')
    const { status, value } = await add(text)
    expect(status).toBe(200)
    expect(value.unknown).toEqual([])
    expect(value.projects.map(({ path, kind }: ProjectInfo) => [path, kind])).toEqual([
      ['wp-plugins/woocommerce', 'plugin'], ['wp-plugins/akismet/dev', 'plugin'], ['wp-themes/koji', 'theme'], ['wp/dev', 'core'], ['meta/forums', 'meta'], ['apps/android', 'app'], ['astra', 'unknown'],
    ])
    // The same project has the same id, and no id says anything.
    expect((await idsOf('wp-themes/koji'))[0]).toBe(value.projects[2].id)
    expect(value.projects[2].id).not.toContain('koji')
  })

  // Each would be a word of a command line.
  it.each(['--force', '-x', '../secret', 'wp/../x', 'yoast seo', 'https://example.org/a', 'a;b', 'wp-plugins/woo/--no-ai', 'wp-plugins/woo/nope', '$(id)', 'a\u0000b', `a${'b'.repeat(300)}`])('gives no id for %j', async (line) => {
    const { value } = await add(`koji\n${line}`)
    expect(value.projects.map((p: ProjectInfo) => p.path)).toEqual(['koji'])
    expect(value.unknown).toHaveLength(1)
  })

  it.each([undefined, 1, '', ' \n '])('answers 400 to %j', async (text) => {
    expect((await add(text)).status).toBe(400)
  })

  it('takes no more than a hundred at a time', async () => {
    expect((await add(Array.from({ length: 101 }, (_, i) => `p${i}`).join('\n'))).status).toBe(400)
  })
})

describe('POST /api/projects/check', () => {
  const results: Record<string, Resolution[]> = {
    'wp-plugins/woo': [
      { input: 'wp-plugins/woo', state: 'ready', type: 'wp-plugins', slug: 'woo', branch: 'dev', count: 312 },
      { input: 'wp-plugins/woo/dev-readme', state: 'ready', type: 'wp-plugins', slug: 'woo', branch: 'dev-readme', count: 4 },
    ],
    quiet: [{ input: 'quiet', state: 'empty', reason: 'nothing waiting or fuzzy' }],
    yoast: [{ input: 'yoast', state: 'not-found', reason: 'no theme or plugin named yoast' }],
    down: [{ input: 'down', state: 'unreachable', reason: 'GET x answered 500' }],
  }
  beforeEach(() => {
    resolve.mockImplementation(async (refs: ProjectRef[], opts) => {
      for (const ref of refs) {
        const input = ref.type ? `${ref.type}/${ref.slug}` : ref.slug
        opts.onProgress?.({ input, state: 'checked', results: results[input]! })
      }
      return refs.flatMap((ref) => results[ref.type ? `${ref.type}/${ref.slug}` : ref.slug]!)
    })
  })

  it('says how much each has, and what one that is not there may have been meant as', async () => {
    search.mockResolvedValue({ ...nothing, plugins: [plugin('wordpress-seo', 'Yoast SEO')] })
    const projectIds = await idsOf('wp-plugins/woo\nquiet\nyoast\ndown')
    const { status, value } = await api.post('/api/projects/check', { projectIds, get: 'waiting', readme: false })
    expect(status).toBe(200)
    expect(value).toEqual([
      { id: projectIds[0], found: [{ path: 'wp-plugins/woo', state: 'ready', count: 312 }, { path: 'wp-plugins/woo/dev-readme', state: 'ready', count: 4 }], suggestions: [] },
      { id: projectIds[1], found: [{ path: 'quiet', state: 'nothing' }], suggestions: [] },
      { id: projectIds[2], found: [{ path: 'yoast', state: 'not-found' }], suggestions: [expect.objectContaining({ path: 'wp-plugins/wordpress-seo', id: expect.any(String) })] },
      { id: projectIds[3], found: [{ path: 'down', state: 'unreachable', reason: 'GET x answered 500' }], suggestions: [] },
    ])
    expect(resolve.mock.calls[0]![1]).toMatchObject({ locale: 'tr', status: 'waiting', readme: false })
  })

  it('refuses what it did not give out, an unknown choice, an empty list, and no locale', async () => {
    const projectIds = await idsOf('quiet')
    const status = async (body: unknown) => (await api.post('/api/projects/check', body)).status
    expect(await status({ projectIds: ['quiet'], get: 'waiting' })).toBe(404)
    expect(await status({ projectIds, get: 'all' })).toBe(400)
    expect(await status({ projectIds, get: 'waiting', readme: 'no' })).toBe(400)
    expect(await status({ projectIds: [], get: 'waiting' })).toBe(400)
    expect(await status({ projectIds: 'quiet', get: 'waiting' })).toBe(400)
    services.unsetConfig('defaultLocale')
    expect(await status({ projectIds, get: 'waiting' })).toBe(409)
    expect(resolve).not.toHaveBeenCalled()
  })
})

describe('GET /api/draft-engines', () => {
  it('names the one of the settings, and what each still needs, and no key', async () => {
    vi.stubEnv('DEEPL_API_KEY', '')
    vi.stubEnv('OPENAI_API_KEY', '')
    saveSecret('OPENAI_API_KEY', 'sk-very-secret')
    saveConfig({ defaultLocale: 'tr', defaultDraftEngine: 'openai' })
    const { value, res } = await api.get('/api/draft-engines')
    expect(value).toMatchObject({ chosen: 'openai', engines: [{ id: 'deepl', needs: 'key' }, { id: 'openai' }, { id: 'local', model: expect.any(String) }, { id: 'none' }] })
    expect(value.engines[1]).not.toHaveProperty('needs')
    expect(res.body).not.toContain('very-secret')
  })
})
