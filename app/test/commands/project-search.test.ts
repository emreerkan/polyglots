import { createHash } from 'node:crypto'
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { arrangeResults, createProjectSearch, searchKey, suggestProjects, type ProjectResults } from '../../src/commands/project-search.js'
import type { DataClient } from '../../src/data/download.js'
import type { Resolution } from '../../src/commands/fetch.js'
import { loadProjectList, searchProjectList, type ListedProject } from '../../src/data/project-list.js'
import { directoryUrl, searchDirectory, type FoundProject } from '../../src/wporg/directory-search.js'
import type { HttpGet } from '../../src/wporg/http.js'
import { parseProjectLines } from '../../src/wporg/projects.js'
import { manifestWith } from '../tui/helpers.js'

const LIST: ListedProject[] = [
  { path: 'apps', name: 'Apps', translatable: false },
  { path: 'apps/android', name: 'WordPress for Android', parent: 'apps', translatable: false },
  { path: 'apps/android/dev', name: 'Development', parent: 'apps/android', translatable: true },
  { path: 'meta', name: 'Meta', translatable: true },
  { path: 'meta/forums', name: 'Forums', parent: 'meta', translatable: true },
  { path: 'meta/forums-old', name: 'Forums (Deprecated)', parent: 'meta', translatable: true, active: false },
  { path: 'meta/plugins-v3', name: 'WordPress Plugin Directory', parent: 'meta', translatable: true },
  { path: 'patterns/core', name: 'Patterns', parent: 'patterns', translatable: true },
  { path: 'wp', name: 'WordPress', translatable: false },
  { path: 'wp/6.9.x', name: '6.9.x', parent: 'wp' },
  { path: 'wp/7.1.x', name: '7.1.x', parent: 'wp' },
  { path: 'wp/dev', name: '7.2.x - Development', parent: 'wp', translatable: true },
  { path: 'wp/dev/admin', name: 'Administration', parent: 'wp/dev', translatable: true },
]
const paths = (rows: { path: string }[]) => rows.map((r) => r.path)
const names = (text: string) => searchProjectList(LIST, text).map((r) => r.name)

const plugin = (slug: string, name = slug, installs?: number): FoundProject => ({
  path: `wp-plugins/${slug}`,
  type: 'wp-plugins',
  slug,
  name,
  ...(installs === undefined ? {} : { installs }),
})
const theme = (slug: string, name = slug): FoundProject => ({ path: `wp-themes/${slug}`, type: 'wp-themes', slug, name })

describe('searchKey', () => {
  it('reads case and spacing as the same search', () => {
    expect(searchKey('  Yoast   SEO ')).toBe('yoast seo')
  })

  it.each(['yo', '', 'wp/dev', 'https:', 'https://translate.wordpress.org'])('does not search for %j', (text) => {
    expect(searchKey(text)).toBeUndefined()
  })
})

describe('searchProjectList', () => {
  it.each(['core', 'wordpress core'])('finds core by the name people use: %s', (text) => {
    expect(names(text)[0]).toBe('WordPress core (7.2.x - Development)')
  })

  it('lists core first for "wordpress", and no release branch', () => {
    const found = paths(searchProjectList(LIST, 'wordpress'))
    expect(found[0]).toBe('wp/dev')
    expect(found).toContain('meta/plugins-v3')
    expect(found.filter((p) => /^wp\/\d/.test(p))).toEqual([])
  })

  it('finds a release branch by its number', () => {
    expect(names('7.1')).toEqual(['WordPress 7.1.x'])
  })

  it('puts the app in front of a name such as Development', () => {
    expect(names('android')).toEqual(['WordPress for Android: Development'])
  })

  it('hides inactive projects, ones that only hold others, and ones fetch does not take', () => {
    expect(paths(searchProjectList(LIST, 'forums'))).toEqual(['meta/forums'])
    expect(searchProjectList(LIST, 'patterns')).toEqual([])
    expect(searchProjectList(LIST, 'meta')).toEqual([])
  })

  it('gives paths that a line of Fetch reads back as the same project', () => {
    for (const row of searchProjectList(LIST, 'wordpress')) {
      expect(parseProjectLines(row.path)).toEqual([{ type: row.type, slug: row.slug }])
    }
  })
})

describe('loadProjectList', () => {
  const body = JSON.stringify({ schema: 1, projects: LIST })
  const entry = { url: 'https://example.invalid/projects.json', bytes: body.length, sha512: createHash('sha512').update(body).digest('hex'), schema: 1, count: LIST.length }
  let dir = ''
  const client = (projects: unknown, content = body): DataClient => ({
    manifest: async () => manifestWith({ projects }),
    download: vi.fn(async (_url: string, opts: { dir: string }) => {
      dir = opts.dir
      const file = join(opts.dir, 'x')
      await writeFile(file, content)
      return file
    }),
  })

  it('downloads the list against the manifest, and leaves no file behind', async () => {
    const c = client(entry)
    expect(await loadProjectList(c)).toEqual(LIST)
    expect(c.download).toHaveBeenCalledWith(entry.url, expect.objectContaining({ maxBytes: entry.bytes, sha512: entry.sha512 }))
    await expect(readdir(dir)).rejects.toThrow()
  })

  it('refuses a manifest without a list, and a list newer than it reads', async () => {
    await expect(loadProjectList(client(undefined))).rejects.toThrow(/no project list/)
    await expect(loadProjectList(client({ ...entry, schema: 2 }))).rejects.toThrow(/Update polyglots/)
  })
})

describe('searchDirectory', () => {
  const answering = (body: unknown, status = 200): HttpGet => vi.fn(async () => ({ status, body: JSON.stringify(body) }))

  it('asks for the typed text and the few fields it shows', () => {
    const url = new URL(directoryUrl('wp-plugins', 'yoast & co'))
    expect(url.origin + url.pathname).toBe('https://api.wordpress.org/plugins/info/1.2/')
    expect(url.searchParams.get('request[search]')).toBe('yoast & co')
    expect(url.searchParams.get('request[fields][description]')).toBe('0')
  })

  it('reads the names as text, without markup, entities or control characters', async () => {
    const http = answering({ plugins: [{ slug: 'a', name: 'A &#8211; <b>B</b>\u001b[2J &amp; C\u202e', active_installs: 5000 }, { slug: 3 }, 'x'] })
    expect(await searchDirectory('wp-plugins', 'abc', { http })).toEqual([plugin('a', 'A – B [2J & C', 5000)])
  })

  it('throws on an error, and on an answer that is not a result', async () => {
    await expect(searchDirectory('wp-themes', 'abc', { http: answering({}, 500) })).rejects.toThrow(/500/)
    await expect(searchDirectory('wp-themes', 'abc', { http: answering({ error: 'no' }) })).rejects.toThrow()
  })
})

describe('createProjectSearch', () => {
  const bodies = (url: string) => (url.includes('/plugins/') ? { plugins: [{ slug: 'yoast', name: 'Yoast' }] } : { themes: [{ slug: 'yo', name: 'Yo' }] })
  const setup = (over: { http?: HttpGet; loadList?: () => Promise<ListedProject[]> } = {}) => {
    const http = vi.fn<HttpGet>(over.http ?? (async (url) => ({ status: 200, body: JSON.stringify(bodies(url)) })))
    const loadList = vi.fn(over.loadList ?? (async () => LIST))
    return { http, loadList, search: createProjectSearch({ http, loadList }) }
  }
  const signal = () => new AbortController().signal

  it('keeps an answer, so the same text again asks nothing', async () => {
    const { http, loadList, search } = setup()
    expect(search.kept('yoast')).toBeUndefined()
    const first = await search.search('yoast', signal())
    expect(first.failed).toEqual([])
    expect(search.kept('yoast')).toEqual(first)
    await search.search('yoast', signal())
    expect(http).toHaveBeenCalledTimes(2)
    await search.search('yoast seo', signal())
    expect(http).toHaveBeenCalledTimes(4)
    expect(loadList).toHaveBeenCalledTimes(1)
  })

  it('answers from the other sources when one fails, and asks only that one again', async () => {
    let down = true
    const { http, search } = setup({
      http: async (url) => {
        if (down && url.includes('/plugins/')) throw new Error('offline')
        return { status: 200, body: JSON.stringify(bodies(url)) }
      },
    })
    const first = await search.search('yoast', signal())
    expect(first.failed).toEqual(['plugins'])
    expect(paths(first.themes)).toEqual(['wp-themes/yo'])
    expect(search.kept('yoast')).toBeUndefined()
    down = false
    http.mockClear()
    expect((await search.search('yoast', signal())).failed).toEqual([])
    expect(http).toHaveBeenCalledTimes(1)
  })

  it('loads the list again after a failure', async () => {
    let down = true
    const { search } = setup({
      loadList: async () => {
        if (down) throw new Error('offline')
        return LIST
      },
    })
    expect((await search.search('forums', signal())).failed).toEqual(['listed'])
    down = false
    expect(paths((await search.search('forums', signal())).listed)).toEqual(['meta/forums'])
  })

  it('does not hold the others up for a slow list, and has it for the next search', async () => {
    let arrive!: (list: ListedProject[]) => void
    const http: HttpGet = async (url) => ({ status: 200, body: JSON.stringify(bodies(url)) })
    const loadList = vi.fn(() => new Promise<ListedProject[]>((resolve) => (arrive = resolve)))
    const search = createProjectSearch({ http, loadList, listWaitMs: 10 })
    expect((await search.search('forums', signal())).failed).toEqual(['listed'])
    arrive(LIST)
    expect(paths((await search.search('forums', signal())).listed)).toEqual(['meta/forums'])
    expect(loadList).toHaveBeenCalledTimes(1)
  })

  it('keeps the last 200 texts and no more', async () => {
    const http = vi.fn(async (url: string) => ({ status: 200, body: JSON.stringify(url.includes('/plugins/') ? { plugins: [] } : { themes: [] }) }))
    const search = createProjectSearch({ http, loadList: async () => [] })
    const { signal } = new AbortController()
    for (let i = 0; i <= 200; i++) await search.search(`text ${i}`, signal)
    expect([search.kept('text 0'), search.kept('text 1'), search.kept('text 200')]).toEqual([undefined, expect.anything(), expect.anything()])
  })

  it('rejects a cancelled search and keeps nothing of it', async () => {
    const controller = new AbortController()
    const { search } = setup({
      http: async (_url, opts) => {
        controller.abort()
        opts!.signal!.throwIfAborted()
        throw new Error('unreachable')
      },
    })
    await expect(search.search('yoast', controller.signal)).rejects.toThrow()
    expect(search.kept('yoast')).toBeUndefined()
  })
})

describe('arrangeResults', () => {
  const many = (make: (slug: string) => FoundProject, prefix: string, n: number) => Array.from({ length: n }, (_, i) => make(`${prefix}${i}`))
  const results = (over: Partial<ProjectResults> = {}): ProjectResults => ({
    listed: searchProjectList(LIST, 'forums'),
    plugins: [...many(plugin, 'p', 8), plugin('my-forum')],
    themes: many(theme, 't', 6),
    failed: [],
    ...over,
  })
  const arrange = (text: string, r: ProjectResults, list = '') => arrangeResults(text, r, parseProjectLines(list))

  it('puts an exact slug first, then the list, five plugins and three themes', () => {
    expect(paths(arrange('my forum', results()).rows)).toEqual([
      'wp-plugins/my-forum',
      'meta/forums',
      ...['p0', 'p1', 'p2', 'p3', 'p4'].map((s) => `wp-plugins/${s}`),
      ...['t0', 't1', 't2'].map((s) => `wp-themes/${s}`),
    ])
  })

  it('leaves out what is on the list, and fills its row', () => {
    const rows = paths(arrange('forum', results(), 'wp-plugins/p1\nmeta/forums\nt0').rows)
    expect(rows).toEqual(['p0', 'p2', 'p3', 'p4', 'p5'].map((s) => `wp-plugins/${s}`).concat(['t1', 't2', 't3'].map((s) => `wp-themes/${s}`)))
  })

  it("leaves out core's parts once core is on the list", () => {
    const admin = results({ listed: searchProjectList(LIST, 'administration'), plugins: [], themes: [] })
    expect(paths(arrange('administration', admin).rows)).toEqual(['wp/dev/admin'])
    expect(arrange('administration', admin, 'wp/dev').rows).toEqual([])
  })

  it('says when the typed text names a project on the list', () => {
    expect(arrange('my-forum', results(), 'wp-plugins/my-forum').onList).toBe(true)
    expect(arrange('Forums', results(), 'meta/forums').onList).toBe(true)
    expect(arrange('forum', results(), 'meta/forums').onList).toBe(false)
  })
})


describe('suggestProjects', () => {
  const missing = (input: string): Resolution => ({ input, state: 'not-found', reason: '' })
  const ready = (slug: string): Resolution => ({ input: slug, state: 'ready', type: 'wp-plugins', slug, count: 1 })
  const answering = (over: Partial<ProjectResults>) => {
    const search = vi.fn(async () => ({ listed: [], plugins: [], themes: [], failed: [], ...over }))
    return { kept: () => undefined, search }
  }
  const YOAST = [plugin('wordpress-seo', 'Yoast SEO'), plugin('duplicate-post', 'Yoast Duplicate Post'), plugin('rank-math', 'Rank Math SEO')]

  it('searches for each project not found, by its words, and only for those', async () => {
    const search = answering({ plugins: YOAST })
    const found = await suggestProjects([missing('yoast'), ready('koji')], search)
    expect([...found.keys()]).toEqual(['yoast'])
    expect(paths(found.get('yoast')!)).toEqual(['wp-plugins/wordpress-seo', 'wp-plugins/duplicate-post'])
    expect(search.search).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['wp-plugins/yoast-seo', 'yoast seo'],
    ['wp-plugins/yoast-seo/dev', 'yoast seo'],
    ['meta/forum', 'forum'],
    ['apps/android', 'android'],
  ])('searches for the name in %s', async (input, text) => {
    const search = answering({})
    await suggestProjects([missing(input)], search)
    expect(search.search).toHaveBeenCalledWith(text, expect.anything())
  })

  // The directory answers "my custom plugin" with hide-my-wp and my-calendar.
  it('suggests nothing when no result has the words', async () => {
    const found = await suggestProjects([missing('my-custom-plugin')], answering({ plugins: [plugin('hide-my-wp', 'Hide My WP'), plugin('my-calendar', 'My Calendar')] }))
    expect(found.size).toBe(0)
  })

  it('matches a name written with other spacing', async () => {
    const found = await suggestProjects([missing('contactform7')], answering({ plugins: [plugin('contact-form-7', 'Contact Form 7')] }))
    expect(paths(found.get('contactform7')!)).toEqual(['wp-plugins/contact-form-7'])
  })

  it('leaves out what the list has already', async () => {
    const found = await suggestProjects([missing('yoast'), ready('wordpress-seo')], answering({ plugins: YOAST }))
    expect(paths(found.get('yoast')!)).toEqual(['wp-plugins/duplicate-post'])
  })

  it('gives at most three for a project', async () => {
    const found = await suggestProjects([missing('forum')], answering({ plugins: Array.from({ length: 5 }, (_, i) => plugin(`forum-${i}`)) }))
    expect(found.get('forum')).toHaveLength(3)
  })

  // The sources can take 25 seconds for five names, and one that waits for the
  // list of core projects does not listen to a signal.
  it('ends at once when it is cancelled, also while a source goes on', async () => {
    const leaving = new AbortController()
    const search = { kept: () => undefined, search: vi.fn(() => new Promise<ProjectResults>(() => {})) }
    const asked = suggestProjects([missing('yoast'), missing('forum')], search, leaving.signal)
    leaving.abort(new Error('left'))
    await expect(asked).rejects.toThrow('left')
    expect(search.search).toHaveBeenCalledTimes(1)
    await expect(suggestProjects([missing('yoast')], search, leaving.signal)).rejects.toThrow('left')
    expect(search.search).toHaveBeenCalledTimes(1)
  })

  // A pasted list of the wrong thing must not become a hundred requests, nor
  // an outage a wait of five seconds for each line.
  it('asks for a few only, and stops when nothing answers', async () => {
    const all = Array.from({ length: 12 }, (_, i) => missing(`missing-${i}`))
    const up = answering({})
    await suggestProjects(all, up)
    expect(up.search).toHaveBeenCalledTimes(5)
    const down = answering({ failed: ['listed', 'plugins', 'themes'] })
    await suggestProjects(all, down)
    expect(down.search).toHaveBeenCalledTimes(1)
  })
})
