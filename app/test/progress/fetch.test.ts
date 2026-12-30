import { describe, expect, it } from 'vitest'
import type { BatchItemEvent } from '../../src/commands/batch.js'
import type { CheckProgress, DownloadProgress, Resolution } from '../../src/commands/fetch.js'
import type { FoundProject } from '../../src/wporg/directory-search.js'
import { reduceFetch, type FetchEvent } from '../../src/progress/fetch.js'
import { sortByItem } from '../../src/progress/items.js'

const koji = { input: 'koji', file: '/f/wp-themes-koji-tr.po' }
const woo = { input: 'wp-plugins/woo', file: '/f/wp-plugins-woo-dev-tr.po' }
const readme = { input: 'wp-plugins/woo/dev-readme', file: '/f/wp-plugins-woo-dev-readme-tr.po' }

const ready = (input: string, slug: string, count: number, branch?: string): Resolution => ({
  input, state: 'ready', type: branch === undefined ? 'wp-themes' : 'wp-plugins', slug, count, ...(branch === undefined ? {} : { branch }),
})
const checked = (input: string, ...results: Resolution[]) => ({ type: 'check', input, state: 'checked', results })
const downloaded = ({ input, file }: typeof koji) => ({ type: 'download', input, state: 'downloaded', result: { input, file, state: 'fetched' } })
const PROJECTS = { type: 'projects', get: 'waiting', locale: 'tr', parallel: 2, inputs: ['koji', 'wp-plugins/woo', 'yoast', 'quiet'] }
const CHECKED = [
  PROJECTS,
  { type: 'check', input: 'koji', state: 'checking' },
  checked('koji', ready('koji', 'koji', 50)),
  checked('wp-plugins/woo', ready('wp-plugins/woo', 'woo', 300, 'dev'), ready('wp-plugins/woo/dev-readme', 'woo', 10, 'dev-readme')),
  checked('yoast', { input: 'yoast', state: 'not-found', reason: 'no theme or plugin named yoast' }),
  checked('quiet', { input: 'quiet', state: 'empty', reason: 'nothing waiting or fuzzy' }),
  { type: 'suggested', input: 'yoast', projects: [{ path: 'wp-plugins/wordpress-seo', name: 'Yoast SEO' }] },
]
const DOWNLOADED = [...CHECKED, downloaded(koji), downloaded(woo), downloaded(readme)]
const summary = (file: string, patch = {}) => ({ file, locale: 'tr', reviewed: 50, pending: 0, problems: 1, unreviewed: 0, ...patch })
const RUNNING = [
  ...DOWNLOADED,
  { type: 'item-start', item: koji, t: 1000 },
  { type: 'item-start', item: woo, t: 1000 },
  { type: 'start', file: koji.file, total: 50, reviewable: 50, item: koji },
  { type: 'start', file: woo.file, total: 300, reviewable: 300, item: woo },
  { type: 'batch-start', index: 1, of: 1, size: 50, at: 1000, item: koji },
  { type: 'batch-start', index: 1, of: 3, size: 100, at: 1000, item: woo },
  { type: 'batch-done', index: 1, problems: 4, at: 61_000, item: woo },
  { type: 'batch-start', index: 2, of: 3, size: 100, at: 61_000, item: woo },
]

const reduce = (events: object[], opts: Parameters<typeof reduceFetch>[1] = { now: 61_000 }) => reduceFetch(events as FetchEvent[], opts)
const states = (events: object[], opts?: Parameters<typeof reduceFetch>[1]) => Object.fromEntries(reduce(events, opts).projects.map((p) => [p.input, p.state]))

describe('sortByItem', () => {
  it('gives each file its own events in their order, and apart those of no file', () => {
    const events = [{ type: 'job' }, { type: 'a', item: koji }, { type: 'b', item: woo }, { type: 'c', item: koji }, { type: 'paused' }]
    const { items, rest } = sortByItem(events)
    expect(items.map(({ item, events }) => [item, events.map((e) => e.type)])).toEqual([[koji, ['a', 'c']], [woo, ['b']]])
    expect(rest.map((e) => e.type)).toEqual(['job', 'paused'])
  })

  // It comes from a file on the disk, whatever wrote it.
  it('takes no item from what is none', () => {
    expect(sortByItem([{ type: 'a', item: null }, { type: 'b', item: {} }, { type: 'c', item: 'x' }]).items).toEqual([])
  })
})

describe('a fetch', () => {
  // The page cannot import these from src/commands: they bring Node's types.
  it('reads the events as the command writes them', () => {
    const events: Array<(e: never) => FetchEvent> = [
      (e: CheckProgress) => ({ type: 'check', ...e }),
      (e: DownloadProgress) => ({ type: 'download', ...e }),
      (e: { input: string; projects: FoundProject[] }) => ({ type: 'suggested', ...e }),
      (e: Extract<BatchItemEvent, { type: 'end' }>) => ({ ...e, type: 'item-end', t: 1 }),
    ]
    expect(events).toHaveLength(4)
  })

  it('has every project from the start, before any is checked', () => {
    expect(reduce([])).toMatchObject({ phase: 'checking', projects: [] })
    expect(reduce([PROJECTS])).toMatchObject({ phase: 'checking', get: 'waiting', locale: 'tr', checked: 0, toCheck: 4 })
    expect(states([PROJECTS, { type: 'check', input: 'koji', state: 'checking' }])).toEqual({ koji: 'checking', 'wp-plugins/woo': 'queued', yoast: 'queued', quiet: 'queued' })
  })

  it('says what each check found, in the place of the line that brought it', () => {
    const state = reduce(CHECKED)
    expect(state).toMatchObject({ phase: 'downloading', checked: 4, toCheck: 4, downloaded: 0, toDownload: 3 })
    expect(state.projects.map(({ input, state, count, reason, suggestions }) => [input, state, count ?? reason, suggestions.length])).toEqual([
      ['koji', 'ready', 50, 0],
      ['wp-plugins/woo', 'ready', 300, 0],
      ['wp-plugins/woo/dev-readme', 'ready', 10, 0],
      ['yoast', 'not-found', 'no theme or plugin named yoast', 1],
      ['quiet', 'nothing', 'nothing waiting or fuzzy', 0],
    ])
  })

  // The command runs it once, under the first of the two lines.
  it('has a project once that two lines name', () => {
    const inputs = ['koji', 'wp-themes/koji']
    expect(states([{ ...PROJECTS, inputs }, checked('koji', ready('koji', 'koji', 5)), checked('wp-themes/koji', ready('wp-themes/koji', 'koji', 5))])).toEqual({ koji: 'ready' })
  })

  // A release brings its parts, and a plugin its readme. Two rows with one name
  // are one too many for a table.
  it('has a project once that a line brings and another line names', () => {
    const admin = { input: 'wp/dev/admin', state: 'ready', type: 'wp', slug: 'dev/admin', count: 7 } as const
    const dev = { input: 'wp/dev', state: 'ready', type: 'wp', slug: 'dev', count: 9 } as const
    const list = { ...PROJECTS, inputs: ['wp/dev', 'wp/dev/admin'] }
    const names = (events: object[]) => reduce(events).projects.map((p) => [p.input, p.state])
    const events = [list, checked('wp/dev', dev, admin)]
    expect(names(events)).toEqual([['wp/dev', 'ready'], ['wp/dev/admin', 'ready']])
    expect(reduce(events).toDownload).toBe(2)
    const file = '/f/wp-dev-admin-tr.po'
    expect(names([...events, checked('wp/dev/admin', admin), downloaded({ input: 'wp/dev/admin', file })])).toEqual([['wp/dev', 'ready'], ['wp/dev/admin', 'downloaded']])
    const down = { input: 'wp/dev/admin', state: 'unreachable', reason: 'x' } as const
    expect(names([list, checked('wp/dev', dev, down), checked('wp/dev/admin', down)])).toEqual([['wp/dev', 'ready'], ['wp/dev/admin', 'unreachable']])
  })

  it('has a failed download apart, and goes on to the runs when all are over', () => {
    const failed = { type: 'download', input: 'koji', state: 'downloaded', result: { input: 'koji', state: 'failed', reason: 'export answered 500' } }
    const events = [...CHECKED, { type: 'download', input: 'koji', state: 'downloading' }]
    expect(states(events).koji).toBe('downloading')
    const state = reduce([...events, failed, downloaded(woo), downloaded(readme)])
    expect(state).toMatchObject({ phase: 'working', downloaded: 3, toDownload: 3 })
    expect(state.projects[0]).toMatchObject({ state: 'failed', reason: 'export answered 500' })
    expect(state.projects[1]!.state).toBe('downloaded')
  })

  it('reduces each project by itself, and adds no two of them up', () => {
    const { projects } = reduce(RUNNING)
    expect(projects.map((p) => [p.input, p.state, p.review?.batchIndex, p.review?.batchesTotal])).toEqual([
      ['koji', 'working', 1, 1], ['wp-plugins/woo', 'working', 2, 3], ['wp-plugins/woo/dev-readme', 'downloaded', undefined, undefined], ['yoast', 'not-found', undefined, undefined], ['quiet', 'nothing', undefined, undefined],
    ])
  })

  it('has the time that is left for all of them, until the person holds the run', () => {
    // koji has timed no batch of its own, so its 50 strings count half a second
    // each. That is less than the two minutes of the other, which is what is
    // left for all of them.
    expect(reduce(RUNNING).overall).toMatchObject({ done: 0, running: 2, queued: 1, remainingMs: 120_000 })
    const held = reduce(RUNNING, { now: 61_000, held: 'pause' }).overall!
    expect([held.held, held.remainingMs]).toEqual(['pause', undefined])
  })

  it('tells a whole end from one that was stopped, refused, failed or never came', () => {
    const end = (item: typeof koji, outcome: object) => ({ type: 'item-end', item, outcome, t: 90_000 })
    const done = [...RUNNING, { type: 'done', summary: summary(koji.file), item: koji }, end(koji, { state: 'done', summary: summary(koji.file) })]
    expect(states(done)).toMatchObject({ koji: 'done', 'wp-plugins/woo': 'working' })
    expect(states([...RUNNING, end(koji, { state: 'done', summary: summary(koji.file, { pending: 3 }) })]).koji).toBe('stopped')
    expect(states([...RUNNING, end(koji, { state: 'done', summary: { file: koji.file, translated: 3, stopped: 'stopped before batch 2' } })]).koji).toBe('stopped')
    const failed = '3 batches failed in a row: no.'
    expect(reduce([...RUNNING, end(koji, { state: 'done', summary: summary(koji.file, { pending: 3, failed }) })]).projects[0]).toMatchObject({ state: 'failed', reason: failed })
    const others = reduce([...RUNNING, end(koji, { state: 'failed', reason: 'bad po' }), end(woo, { state: 'stopped', reason: 'signed out' }), end(readme, { state: 'stopped' })]).projects
    expect(others.slice(0, 3).map((p) => [p.state, p.reason])).toEqual([['failed', 'bad po'], ['refused', 'signed out'], ['not-started', undefined]])
  })

  it('leaves none of them going when the run is over, also when it said nothing at its end', () => {
    expect(states(RUNNING, { now: 0, isOver: true })).toEqual({
      koji: 'stopped', 'wp-plugins/woo': 'stopped', 'wp-plugins/woo/dev-readme': 'not-started', yoast: 'not-found', quiet: 'nothing',
    })
    expect(reduce(RUNNING, { now: 0, isOver: true }).phase).toBe('over')
    expect(states([PROJECTS, { type: 'check', input: 'koji', state: 'checking' }], { now: 0, isOver: true })).toMatchObject({ koji: 'not-started', quiet: 'not-started' })
  })

  it('reduces a review of approved strings as a review', () => {
    const state = reduce([{ ...PROJECTS, get: 'approved' }, ...RUNNING.slice(1)])
    expect(state.get).toBe('approved')
    expect(state.projects[0]!.review).toMatchObject({ batchIndex: 1 })
  })

  it('reduces a translate as one', () => {
    const events = [{ ...PROJECTS, get: 'untranslated', inputs: ['koji'] }, checked('koji', ready('koji', 'koji', 50)), downloaded(koji), { type: 'item-start', item: koji, t: 1 }, { type: 'start', file: koji.file, total: 50, pending: 40, item: koji }]
    const [project] = reduce(events).projects
    expect(project!.translate).toMatchObject({ pending: 40 })
    expect(project!.review).toBeUndefined()
  })
})
