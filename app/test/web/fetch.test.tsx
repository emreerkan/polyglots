// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectInfo } from '../../src/serve/api-types.js'
import { App } from '../../web/app/App.js'
import { session, TOKEN_KEY } from '../../web/lib/session.js'
import { fakeRuns, fileInfo, projectInfo, type FakeRuns } from './fake-runs.js'

// The Fetch screen in the whole page: the search and the list, a fetch of
// several projects, and the replies.

let server: FakeRuns

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  server = fakeRuns()
})
afterEach(() => {
  cleanup()
  session.end()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(path = '/fetch') {
  history.replaceState(null, '', path)
  await session.start()
  render(<App />)
  await act(async () => {})
}
const main = () => screen.getByRole('main')
const text = () => main().textContent!.replace(/\s+/g, ' ')
const says = (words: string | RegExp) => waitFor(() => (typeof words === 'string' ? expect(text()).toContain(words) : expect(text()).toMatch(words)), { timeout: 3000 })
const button = (name: string) => within(main()).getByRole('button', { name })
const radio = (name: string | RegExp) => within(main()).getByRole('radio', { name })
const field = () => screen.getByRole('textbox', { name: 'Project' }) as HTMLInputElement
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const bodies = (route = 'POST /api/runs') => server.to(route).map(({ body }) => JSON.parse(String(body)) as unknown)
/** The rows of a table, by the words of their cells. */
const rows = (name: string) =>
  within(screen.getByRole('grid', { name })).getAllByRole('row').slice(1).map((row) => [...row.querySelectorAll('[role=rowheader],[role=gridcell]')].map((cell) => cell.textContent!.replace(/\s+/g, ' ')))
/** The projects of the list by their names, without what stands under them. */
const chosen = () =>
  within(screen.getByRole('grid', { name: 'Chosen projects' })).getAllByRole('row').slice(1).flatMap((row) => {
    const name = row.querySelector('[role=rowheader]')?.cloneNode(true) as Element | undefined
    name?.querySelectorAll('div').forEach((under) => under.remove())
    return name ? [name.textContent!] : []
  })

const woo = projectInfo('wp-plugins/woocommerce', { name: 'WooCommerce', installs: 7_000_000 })
const extra = projectInfo('wp-plugins/woo-extra', { name: 'Woo Extra' })
const answerSearch = (answer: { projects?: ProjectInfo[]; isListed?: boolean; failed?: string[] }) =>
  server.on('GET /api/projects/search', () => ({ projects: [], isListed: false, failed: [], ...answer }))
async function add(line: string) {
  type(line)
  fireEvent.click(button('Add'))
  await waitFor(() => expect(field().value).toBe(''))
}

describe('choosing projects', () => {
  it('finds them by their name once the typing pauses, and adds the one that is pressed', async () => {
    answerSearch({ projects: [woo, extra], failed: ['themes'] })
    await open()
    for (const value of ['w', 'wo', 'woo']) type(value)
    await waitFor(() => screen.getByRole('grid', { name: 'Found projects' }), { timeout: 3000 })
    expect(server.to('GET /api/projects/search').map(({ path }) => path.split('?')[1])).toEqual(['text=woo'])
    // One column and a button, so that both are seen in a narrow window.
    expect(rows('Found projects')).toEqual([['WooCommerce wp-plugins/woocommercePlugin · 7,000,000+ installsEnter adds it', ''], ['Woo Extra wp-plugins/woo-extraPlugin', '']])
    expect(text()).toContain('The theme search did not answer')
    fireEvent.click(button('Add WooCommerce'))
    await waitFor(() => expect(chosen()).toEqual(['WooCommerce wp-plugins/woocommerce']))
    // The next one is asked for without it.
    await waitFor(() => expect(server.to('GET /api/projects/search').at(-1)!.path).toContain('chosen=id-of-wp-plugins%2Fwoocommerce'))
  })

  it('adds the first one with Enter, as the terminal app does, or what was typed when that is asked for', async () => {
    answerSearch({ projects: [woo, extra] })
    await open()
    type('woo')
    await waitFor(() => screen.getByRole('grid', { name: 'Found projects' }), { timeout: 3000 })
    fireEvent.submit(field().closest('form')!)
    await waitFor(() => expect(chosen()).toEqual(['WooCommerce wp-plugins/woocommerce']))
    expect(field().value).toBe('')
    expect(server.to('POST /api/projects')).toEqual([])
    type('woo')
    await waitFor(() => button('Add “woo” as typed'), { timeout: 3000 })
    fireEvent.click(button('Add “woo” as typed'))
    await waitFor(() => expect(chosen()).toEqual(['WooCommerce wp-plugins/woocommerce', 'woo']))
  })

  // The rows are those of the text before until the next are there.
  it('does not add with Enter what another text has found, nor one beside a project that is on the list', async () => {
    answerSearch({ projects: [woo] })
    await open()
    type('woo')
    await waitFor(() => screen.getByRole('grid', { name: 'Found projects' }), { timeout: 3000 })
    type('astra')
    fireEvent.submit(field().closest('form')!)
    await waitFor(() => expect(chosen()).toEqual(['astra']))
    answerSearch({ projects: [extra], isListed: true })
    type('koji')
    await says('It is on your list already')
    fireEvent.submit(field().closest('form')!)
    await waitFor(() => expect(chosen()).toEqual(['astra', 'koji']))
  })

  it('has the focus in the search field after one was added, or the last was removed', async () => {
    answerSearch({ projects: [woo] })
    await open()
    type('woo')
    const add = await screen.findByRole('button', { name: 'Add WooCommerce' }, { timeout: 3000 })
    act(() => add.focus())
    fireEvent.click(add)
    await waitFor(() => expect(document.activeElement).toBe(field()))
    const remove = button('Remove WooCommerce')
    act(() => remove.focus())
    fireEvent.click(remove)
    await waitFor(() => expect(document.activeElement).toBe(field()))
  })

  it('says when nothing has the name, and when it is on the list', async () => {
    await open()
    type('zzzz')
    await says('No project has this name')
    answerSearch({ isListed: true })
    type('zzzzz')
    await says('It is on your list already')
    expect(text()).not.toContain('No project has this name')
  })

  it('adds an address with Enter, once, and says what is none', async () => {
    await open()
    await add('https://translate.wordpress.org/locale/tr/default/wp-themes/koji/')
    await add('wp-themes/koji')
    expect(chosen()).toEqual(['wp-themes/koji'])
    type('yoast seo')
    fireEvent.click(button('Add'))
    await says('“yoast seo” names no project')
    expect(field().value).toBe('yoast seo')
  })

  it('takes a pasted list, and lets go of what is removed', async () => {
    await open()
    fireEvent.click(button('Paste a list'))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Projects' }), { target: { value: 'koji\nastra\nyoast seo' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add them' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(chosen()).toEqual(['koji', 'astra'])
    expect(text()).toContain('“yoast seo” names no project')
    fireEvent.click(button('Remove koji'))
    expect(chosen()).toEqual(['astra'])
  })

  it('has on its list what the address names', async () => {
    await open(`/fetch?project=${encodeURIComponent('koji\nwp/dev')}&get=untranslated`)
    await waitFor(() => expect(chosen()).toEqual(['koji', 'wp/dev']))
    expect((radio(/^What is untranslated/) as HTMLInputElement).checked).toBe(true)
  })
})

describe('starting a fetch', () => {
  it('reviews what waits, unless something else is chosen', async () => {
    await open('/fetch?project=koji')
    await waitFor(() => expect(chosen()).toEqual(['koji']))
    act(() => {
      button('Fetch and review').click()
      button('Fetch and review').click()
    })
    await waitFor(() => expect(location.pathname).toBe('/fetch/started-1'))
    expect(bodies()).toEqual([{ kind: 'fetch', projectIds: ['id-of-koji'], get: 'waiting', readme: true, fresh: false, noAi: false, parallel: 1 }])
  })

  it('translates what is untranslated, with the engine that is chosen, and has no choice of a review there', async () => {
    await open('/fetch?project=koji')
    await waitFor(() => expect(chosen()).toEqual(['koji']))
    fireEvent.click(radio(/^What is untranslated/))
    expect(screen.queryByRole('checkbox', { name: 'Rules only' })).toBeNull()
    await waitFor(() => radio(/^Translation memory only/))
    fireEvent.click(radio(/^Translation memory only/))
    fireEvent.click(screen.getByRole('checkbox', { name: /readme/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'From the start' }))
    fireEvent.click(button('Fetch and translate'))
    await waitFor(() => expect(bodies()).toEqual([{ kind: 'fetch', projectIds: ['id-of-koji'], get: 'untranslated', readme: false, fresh: true, engine: 'none', parallel: 1 }]))
  })

  it('reviews approved strings again, with the choices of a review, and counts them first', async () => {
    server.on('POST /api/projects/check', () => [
      { id: 'id-of-wp/dev', found: [{ path: 'wp/dev', state: 'ready', count: 8312 }, { path: 'wp/dev/admin', state: 'ready', count: 3692 }], suggestions: [] },
      { id: 'id-of-koji', found: [{ path: 'koji', state: 'nothing' }], suggestions: [] },
    ])
    await open(`/fetch?project=${encodeURIComponent('wp/dev\nkoji')}`)
    await waitFor(() => expect(chosen()).toEqual(['wp/dev', 'koji']))
    fireEvent.click(radio(/^What is approved already/))
    expect(text()).toContain('It can be a long run')
    fireEvent.click(button('See what there is'))
    await says('12,004 approved strings in all')
    expect(bodies('POST /api/projects/check')).toMatchObject([{ get: 'approved' }])
    fireEvent.click(screen.getByRole('checkbox', { name: 'Rules only' }))
    fireEvent.click(button('Fetch and review'))
    await waitFor(() => expect(bodies()).toEqual([{ kind: 'fetch', projectIds: ['id-of-wp/dev', 'id-of-koji'], get: 'approved', readme: true, fresh: false, noAi: true, parallel: 1 }]))
  })

  it('has chosen what the address names', async () => {
    for (const [get, name] of [['approved', /^What is approved/], ['untranslated', /^What is untranslated/], ['nonsense', /^What waits/]] as const) {
      await open(`/fetch?get=${get}`)
      expect((radio(name) as HTMLInputElement).checked).toBe(true)
      cleanup()
    }
  })

  // A file from before is not downloaded again, and is somebody's work.
  it('says what becomes of the files of before', async () => {
    await open()
    await says('An older download of the same project is replaced')
    fireEvent.click(radio(/^What is untranslated/))
    await says('it is kept, and the work goes on in it')
    expect(text()).toContain('Every fuzzy string in it is written over')
    fireEvent.click(await screen.findByRole('radio', { name: /^Translation memory only/ }))
    await says('Only the fuzzy strings that the memory has are written over')
    expect(text()).not.toContain('Every fuzzy string')
  })

  it('asks for a project first, and for a locale', async () => {
    const { locale: _, ...info } = server.info
    server.info = info
    await open()
    await says('Choose your locale first')
    fireEvent.click(button('Fetch and review'))
    await says('Add a project first')
    expect(bodies()).toEqual([])
    await add('koji')
    fireEvent.click(button('Fetch and review'))
    await says('Choose your locale first, in the setup.')
  })

  it('shows what there is before the start, with what a wrong name may have meant', async () => {
    server.on('POST /api/projects/check', () => [
      { id: 'id-of-wp-plugins/woo', found: [{ path: 'wp-plugins/woo', state: 'ready', count: 1312 }, { path: 'wp-plugins/woo/dev-readme', state: 'ready', count: 4 }], suggestions: [] },
      { id: 'id-of-quiet', found: [{ path: 'quiet', state: 'nothing' }], suggestions: [] },
      { id: 'id-of-yoast', found: [{ path: 'yoast', state: 'not-found' }], suggestions: [projectInfo('wp-plugins/wordpress-seo', { name: 'Yoast SEO' })] },
      { id: 'id-of-down', found: [{ path: 'down', state: 'unreachable', reason: 'answered 500' }], suggestions: [] },
    ])
    await open(`/fetch?project=${encodeURIComponent('wp-plugins/woo\nquiet\nyoast\ndown')}`)
    await waitFor(() => expect(chosen()).toHaveLength(4))
    fireEvent.click(button('See what there is'))
    await says('1,312 strings, and 4 in dev-readme')
    expect(bodies('POST /api/projects/check')).toEqual([{ projectIds: ['id-of-wp-plugins/woo', 'id-of-quiet', 'id-of-yoast', 'id-of-down'], get: 'waiting', readme: true }])
    // Under the name, so that Remove is seen in a narrow window too.
    expect(rows('Chosen projects')).toEqual([
      ['wp-plugins/wooPlugin1,312 strings, and 4 in dev-readme', ''],
      ['quietTheme or pluginNothing to do', ''],
      ['yoastTheme or pluginThere is no such project', ''],
      ['downTheme or pluginIt could not be looked up: answered 500', ''],
    ])
    // The right one takes the place of the wrong one.
    fireEvent.click(button('Take Yoast SEO'))
    expect(chosen()).toEqual(['wp-plugins/woo', 'quiet', 'Yoast SEO wp-plugins/wordpress-seo', 'down'])
    // Other strings, so what was found says nothing of them.
    fireEvent.click(radio(/^What is untranslated/))
    expect(text()).not.toContain('1,312')
  })
})

const T = 1_798_000_000_000
const koji = { input: 'koji', file: '/f/wp-themes-koji-tr.po' }
const plugin = { input: 'wp-plugins/woo', file: '/f/wp-plugins-woo-dev-tr.po' }
const checked = (input: string, result: object) => ({ type: 'check', input, state: 'checked', results: [{ input, ...result }] })
const LIST = [
  { type: 'job', pid: 42, command: 'fetch' },
  { type: 'projects', get: 'waiting', locale: 'tr', parallel: 1, inputs: ['koji', 'wp-plugins/woo', 'yoast'] },
  { type: 'check', input: 'koji', state: 'checking' },
]
const CHECKED = [
  ...LIST,
  checked('koji', { state: 'ready', type: 'wp-themes', slug: 'koji', count: 50 }),
  checked('wp-plugins/woo', { state: 'ready', type: 'wp-plugins', slug: 'woo', branch: 'dev', count: 300 }),
  checked('yoast', { state: 'not-found', reason: 'no theme or plugin named yoast' }),
  { type: 'suggested', input: 'yoast', projects: [{ path: 'wp-plugins/wordpress-seo', name: 'Yoast SEO' }] },
]
const DOWNLOADED = [...CHECKED, ...[koji, plugin].map(({ input, file }) => ({ type: 'download', input, state: 'downloaded', result: { input, file, state: 'fetched' } }))]
const summary = ({ file }: typeof koji, patch = {}) => ({
  file, locale: 'tr', total: 50, skipped: 0, reviewed: 50, problems: 5, needsReview: 0, approvable: 45, unreviewed: 0, pending: 0, repaired: 3, written: 5, byRule: {}, byGroup: {}, problemsFile: file.replace('.po', '-repaired.po'), ...patch,
})
const doneOf = (item: typeof koji, patch = {}) => [{ type: 'done', summary: summary(item, patch), item }, { type: 'item-end', item, outcome: { file: item.file, state: 'done', summary: summary(item, patch) }, t: T + 60_000 }]
const batch = (item: typeof koji, index: number, of: number, at: number) => ({ type: 'batch-start', index, of, size: 50, at, item })
const GOING = [
  ...DOWNLOADED,
  { type: 'item-start', item: koji, t: T },
  { type: 'start', file: koji.file, total: 50, reviewable: 50, item: koji },
  batch(koji, 1, 1, T),
  { type: 'entries', index: 1, entries: [{ key: 'a', msgid: 'Cart', outcome: 'approved', text: 'Sepet' }], item: koji },
  { type: 'batch-done', index: 1, problems: 2, at: T + 60_000, item: koji },
  ...doneOf(koji),
  { type: 'item-start', item: plugin, t: T + 60_000 },
  { type: 'start', file: plugin.file, total: 300, reviewable: 300, item: plugin },
  batch(plugin, 1, 6, T + 60_000),
  { type: 'batch-done', index: 1, problems: 0, at: T + 120_000, item: plugin },
  { type: 'warning', message: 'the run log could not be opened', item: plugin },
  batch(plugin, 2, 6, T + 120_000),
]
const END = (...ends: Array<[string, object]>) => [{ type: 'batch-end', tally: {}, rows: ends.map(([input, end]) => ({ input, end })), replyUnits: [] }, { type: 'exit', code: 0 }]
const put = (events: Array<Record<string, unknown>>, patch: object = {}) => server.put({ id: 'a', kind: 'fetch', title: 'koji and 2 more', ...patch }, events)
/** What each project says: its state, and what stands under it. */
const states = () =>
  Object.fromEntries(within(screen.getByRole('grid', { name: 'Projects' })).getAllByRole('row').slice(1).map((row) => {
    const [name, state] = row.querySelectorAll('[role=rowheader],[role=gridcell]')
    const tag = state!.querySelector('.ui-tag')!.textContent!
    return [name!.textContent, `${tag}: ${state!.textContent!.slice(tag.length)}`]
  }))

describe('a fetch that goes on', () => {
  it('has every project of the list while they are looked up', async () => {
    put(LIST)
    await open('/fetch/a')
    await says('Looking up project 1 of 3')
    expect(states()).toMatchObject({ koji: 'Looking it up: ', yoast: 'Waiting: ' })
  })

  it('says how far the downloads are, and what is not there', async () => {
    put([...CHECKED, { type: 'download', input: 'koji', state: 'downloading' }])
    await open('/fetch/a')
    await says('Downloading 1 of 2')
    expect(states()).toEqual({ koji: 'Downloading: 50 strings', 'wp-plugins/woo': 'Waiting: 300 strings', yoast: 'Not found: There is no such project' })
    expect(text()).toContain('Did you mean')
    expect(within(main()).getByRole('link', { name: 'Yoast SEO' }).getAttribute('href')).toBe('/fetch?project=wp-plugins%2Fwordpress-seo&get=waiting')
  })

  it('has each project by itself, and the time that is left for all of them', async () => {
    put(GOING)
    await open('/fetch/a')
    await says('1 of 2 projects done')
    expect(states()).toMatchObject({ koji: 'Finished: 45 can be approved, 3 repaired, 2 need you', 'wp-plugins/woo': expect.stringMatching(/^Working: Batch 2 of 6 · /) })
    // A minute for each batch, and five are left.
    expect(text()).toContain('about 5 minutes left')
    const bar = within(main()).getByRole('progressbar')
    expect(Number(bar.getAttribute('aria-valuenow'))).toBeCloseTo(1 + 1 / 6)
    expect(text()).toContain('CartSepet')
    expect(text()).toContain('wp-plugins/woo: the run log could not be opened')
  })

  it('has the lookups of each project in its own row', async () => {
    const { item } = GOING.find((e) => 'item' in e && (e.item as { input: string }).input === 'wp-plugins/woo') as { item: object }
    put([...GOING, { type: 'activity', index: 2, lookups: 12, at: T + 150_000, item }])
    await open('/fetch/a')
    await says('1 of 2 projects done')
    expect(states()['wp-plugins/woo']).toContain('12 lookups in the memory and glossary')
    expect(states().koji).not.toContain('lookups')
  })

  it('keeps the line of the lookups between two batches, so that no row moves', async () => {
    const { item } = GOING.find((e) => 'item' in e && (e.item as { input: string }).input === 'wp-plugins/woo') as { item: object }
    const lines = () => main().querySelectorAll('td p, [role="rowheader"] p, [role="gridcell"] p').length
    put(GOING)
    await open('/fetch/a')
    await says('1 of 2 projects done')
    const before = lines()
    expect(before).toBe(1)
    await act(async () => server.emit('a', { type: 'batch-done', index: 2, problems: 0, at: T + 150_000, item }))
    await waitFor(() => expect(states()['wp-plugins/woo']).not.toContain(' · '))
    expect(lines()).toBe(before)
  })

  it('has the time of each batch, and of the whole', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(T + 160_000)
    server.put({ id: 'a', kind: 'fetch', title: 'koji and 2 more', startedAt: T - 40_000 }, GOING)
    await open('/fetch/a')
    await says('Running for 3:20')
    expect(states()['wp-plugins/woo']).toMatch(/^Working: Batch 2 of 6 · \d+:\d\d0 lookups in the memory and glossary$/)
    expect(document.querySelector('.ui-progress-working')).not.toBeNull()
  })

  it('is not paused while a download that was begun goes on', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(T + 60_000)
    server.put({ id: 'a', kind: 'fetch', title: 'koji and 2 more', startedAt: T }, [...CHECKED.map((e) => ({ ...e, t: T })), { type: 'download', input: 'koji', state: 'downloading', t: T + 1000 }, { type: 'paused', at: T + 5000 }])
    await open('/fetch/a')
    await says('Downloading 1 of 2')
    expect(text()).toContain('Running for 1:00')
    expect(text()).not.toContain('of work')
  })

  it('makes no guess before a batch has ended', async () => {
    put([...DOWNLOADED, { type: 'item-start', item: koji, t: T }, { type: 'start', file: 'k', total: 50, reviewable: 50, item: koji }, { type: 'batch-start', index: 1, of: 2, size: 25, at: T, item: koji }])
    await open('/fetch/a')
    await says('Estimating after the first batch')
    expect(text()).not.toContain('left')
  })

  // Two rows with one name stopped the screen, and Pause and Stop with it.
  it('stays when a line names what another line brings', async () => {
    const admin = { input: 'wp/dev/admin', state: 'ready', type: 'wp', slug: 'dev/admin', count: 7 }
    put([
      { type: 'projects', get: 'waiting', locale: 'tr', parallel: 1, inputs: ['wp/dev', 'wp/dev/admin'] },
      { type: 'check', input: 'wp/dev', state: 'checked', results: [{ input: 'wp/dev', state: 'ready', type: 'wp', slug: 'dev', count: 9 }, admin] },
    ])
    await open('/fetch/a')
    await says('Looking up project 2 of 2')
    expect(states()).toEqual({ 'wp/dev': 'Waiting: 9 strings', 'wp/dev/admin': 'Waiting: 7 strings' })
    expect(button('Stop')).toBeDefined()
  })

  it('is held by the person, and says so with no time left to tell', async () => {
    put(GOING)
    await open('/fetch/a')
    await says('minutes left')
    act(() => server.emit('a', { type: 'paused', at: T }))
    await says('pauses after the batch in progress')
    expect(text()).not.toContain('minutes left')
    fireEvent.click(button('Stop'))
    expect(screen.getByRole('alertdialog').textContent).toContain('Projects that have not begun do not begin')
  })
})

describe('a fetch that is over', () => {
  const DONE = [...GOING, { type: 'batch-done', index: 2, problems: 0, at: T, item: plugin }, ...doneOf(plugin)]

  it('has the files, and a reply for each project with its own requester', async () => {
    put([...DONE, ...END()], { state: 'done', endedAt: T })
    server.results.set('a', [fileInfo('one-repaired.po', 'r1'), fileInfo('two-repaired.po', 'r2')])
    server.replies.set('a', [{ unit: 'koji', inputs: ['koji'] }, { unit: 'wp-plugins/woo', inputs: ['wp-plugins/woo', 'wp-plugins/woo/dev-readme'] }])
    server.reply = (query) => ({ templates: ['approved'], template: 'approved', reply: `<b>${query.get('unit')}</b> for ${query.get('requester') ?? 'nobody'}` })
    await open('/fetch/a')
    await says('The fetch is finished')
    await waitFor(() => expect(within(main()).getAllByRole('button', { name: 'Download' })).toHaveLength(2))
    const panel = (name: string) => within(screen.getByRole('region', { name }))
    const reply = (name: string) => (panel(name).getByRole('textbox', { name: 'Reply' }) as HTMLTextAreaElement).value
    await waitFor(() => expect(reply('Reply for koji')).toBe('<b>koji</b> for nobody'))
    const both = 'Reply for wp-plugins/woo and wp-plugins/woo/dev-readme'
    await waitFor(() => expect(reply(both)).toBe('<b>wp-plugins/woo</b> for nobody'))
    // All in one answer, however many there are.
    expect(server.to('GET /api/runs/a/replies')).toHaveLength(1)
    expect(server.to('GET /api/runs/a/reply')).toHaveLength(0)
    // Its source, never HTML.
    expect(main().querySelector('.ui-field b')).toBeNull()
    fireEvent.change(panel(both).getByRole('textbox', { name: 'Requester' }), { target: { value: 'jane' } })
    await waitFor(() => expect(reply(both)).toBe('<b>wp-plugins/woo</b> for jane'), { timeout: 3000 })
    expect(reply('Reply for koji')).toBe('<b>koji</b> for nobody')
    expect(panel(both).getByRole('button', { name: 'Copy the reply' })).toBeDefined()
  })

  it('has no reply after a review of approved strings, and does not call them approvable', async () => {
    const events = DONE.map((event) => (event.type === 'projects' ? { ...event, get: 'approved' } : event))
    put([...events, ...END()], { state: 'done', endedAt: T })
    server.results.set('a', [fileInfo('one-approved-repaired.po', 'r1')])
    await open('/fetch/a')
    await says('The fetch is finished')
    expect(text()).toContain('What is approved already')
    expect(text()).toContain('The files are below.')
    expect(states().koji).toBe('Finished: 45 are fine, 3 repaired, 2 need you')
    expect(text()).not.toMatch(/[Rr]eply|replies/)
    expect(server.to('GET /api/runs/a/replies')).toHaveLength(0)
    expect(main().querySelector('a[href*="get=approved"]')).not.toBeNull()
  })

  it('says once that there is no template', async () => {
    put([...DONE, ...END()], { state: 'done', endedAt: T })
    server.replies.set('a', ['koji', 'wp-plugins/woo'].map((unit) => ({ unit, inputs: [unit] })))
    server.reply = () => ({ templates: [], message: 'I fixed 3 entries.' })
    await open('/fetch/a')
    await waitFor(() => expect(screen.getAllByRole('textbox', { name: 'Message for the requester' })).toHaveLength(2))
    expect(text().match(/No reply template/g)).toHaveLength(1)
  })

  it('leads to where a template is made, when the settings have the locale of the fetch', async () => {
    put([...DONE, ...END()], { state: 'done', endedAt: T })
    server.replies.set('a', ['koji', 'wp-plugins/woo'].map((unit) => ({ unit, inputs: [unit] })))
    server.reply = () => ({ templates: [], canMakeTemplate: true, message: 'I fixed 3 entries.' })
    await open('/fetch/a')
    await says('No reply template')
    expect(within(main()).getAllByRole('link', { name: 'Make a template' }).map((a) => a.getAttribute('href'))).toEqual(['/settings?tab=replies'])
    expect(text()).not.toContain('Choose this locale in the settings')
  })

  it('says how to come to a template, when the settings have another locale', async () => {
    put([...DONE, ...END()], { state: 'done', endedAt: T })
    server.replies.set('a', [{ unit: 'koji', inputs: ['koji'] }])
    server.reply = () => ({ templates: [], message: 'I fixed 3 entries.' })
    await open('/fetch/a')
    await says('No reply template for this locale yet. Choose this locale in the settings to make one.')
    expect(within(main()).queryByRole('link', { name: 'Make a template' })).toBeNull()
  })

  it('that the agent refused is a failure with its reason, and leads to the same list', async () => {
    put([
      ...DOWNLOADED, { type: 'item-start', item: koji, t: T }, { type: 'error', message: 'Claude is not signed in.', item: koji },
      { type: 'item-end', item: koji, outcome: { state: 'stopped', reason: 'Claude is not signed in.' }, t: T }, { type: 'stopping', cause: 'refused', at: T },
      { type: 'item-end', item: plugin, outcome: { state: 'stopped' }, t: T }, ...END(),
    ], { state: 'failed', endedAt: T })
    await open('/fetch/a')
    await says('The fetch failed')
    expect(text()).toContain('Claude is not signed in.')
    expect(states()).toMatchObject({ koji: 'Refused: Claude is not signed in.', 'wp-plugins/woo': 'Not started: 300 strings' })
    expect(within(main()).getByRole('link', { name: 'Go on with the list' }).getAttribute('href')).toBe(`/fetch?${new URLSearchParams({ project: 'koji\nwp-plugins/woo\nyoast', get: 'waiting' })}`)
    expect(text()).not.toContain('You stopped')
  })

  it('that had a project give up by itself has it failed, with the reason', async () => {
    const failed = '3 batches failed in a row: You are out of quota.'
    put([...GOING, { type: 'stopping', at: T, cause: 'failed', message: failed, item: plugin }, ...doneOf(plugin, { pending: 300, failed }), ...END()], { state: 'failed', endedAt: T })
    await open('/fetch/a')
    await says('1 project failed')
    expect(states()['wp-plugins/woo']).toBe(`Failed: ${failed}`)
  })

  it('that was stopped is not finished, and keeps the project that gave up before as failed', async () => {
    const failed = '3 batches failed in a row: You are out of quota.'
    put([...GOING, ...doneOf(plugin, { pending: 300, failed }), { type: 'stopping', at: T }, ...END()], { state: 'stopped', endedAt: T })
    await open('/fetch/a')
    await says('The fetch was stopped')
    expect(states()['wp-plugins/woo']).toBe(`Failed: ${failed}`)
    expect(text()).not.toContain('The fetch is finished')
  })

  it('that used up the quota of the drafts has the project failed, with the reason', async () => {
    const failed = 'The quota of DeepL is used'
    const translated = { file: plugin.file, total: 9, pending: 9, translated: 3, fromTm: 0, skipped: 0, fuzzy: 0, failed }
    const untranslated = DOWNLOADED.map((e) => (e.type === 'projects' ? { ...e, get: 'untranslated' } : e))
    put([...untranslated, { type: 'item-start', item: plugin, t: T }, { type: 'stopping', at: T, cause: 'failed', message: failed, item: plugin }, { type: 'done', summary: translated, item: plugin }, { type: 'item-end', item: plugin, outcome: { state: 'done', summary: translated }, t: T }, ...END()], { state: 'failed', endedAt: T })
    await open('/fetch/a')
    await says('1 project failed')
    expect(states()['wp-plugins/woo']).toBe(`Failed: ${failed}`)
  })

  it('that has one project fail says which, and that the others are done', async () => {
    put([...GOING, { type: 'item-end', item: plugin, outcome: { state: 'failed', reason: 'bad po syntax' }, t: T }, ...END()], { state: 'failed', endedAt: T })
    await open('/fetch/a')
    await says('1 project failed')
    expect(states()).toMatchObject({ 'wp-plugins/woo': 'Failed: bad po syntax' })
  })

  // A reason has the address that was asked, the beginning of what answered, or
  // the person's own folder, and this window can be on a screen others see.
  it('says in fixed words why a project was not looked up or not downloaded', async () => {
    const failed = (input: string, reason: string) => ({ type: 'download', input, state: 'downloaded', result: { input, state: 'failed', reason } })
    const reasons = {
      a: 'GET https://translate.wordpress.org/api/projects/a answered 500: <h1>Oops</h1>',
      b: 'rate limited by translate.wordpress.org (5 refusals); try again in a few minutes',
      c: "EACCES: permission denied, open '/Users/jane/polyglots/wp-themes-c-tr.po.part'",
      d: 'fetch failed for https://translate.wordpress.org/projects/d',
      e: 'rate limited by translate.wordpress.org (5 refusals); try again in a few minutes',
    }
    put([
      LIST[0]!, { ...LIST[1], inputs: Object.keys(reasons) },
      ...(['a', 'b'] as const).map((input) => checked(input, { state: 'unreachable', reason: reasons[input] })),
      ...['c', 'd', 'e'].map((slug) => checked(slug, { state: 'ready', type: 'wp-themes', slug, count: 5 })),
      ...(['c', 'd', 'e'] as const).map((input) => failed(input, reasons[input])),
      ...END(),
    ], { state: 'failed', endedAt: T })
    await open('/fetch/a')
    await waitFor(() => expect(screen.getByRole('grid', { name: 'Projects' })).toBeDefined())
    const slow = 'translate.wordpress.org asks to slow down. Try it again in a few minutes.'
    const notSaved = 'The file could not be downloaded, or not be saved in your folder. Look whether the folder can be written to, and try it again later.'
    expect(states()).toEqual({
      a: 'Not looked up: translate.wordpress.org gave no usable answer. Try it again later.',
      b: `Not looked up: ${slow}`,
      c: `Failed: ${notSaved}`,
      d: `Failed: ${notSaved}`,
      e: `Failed: ${slow}`,
    })
    for (const secret of ['https://', 'Oops', '/Users/jane', 'EACCES']) expect(text()).not.toContain(secret)
  })

  it('that found nothing to do says so', async () => {
    put([...LIST.slice(0, 2), checked('koji', { state: 'empty', reason: 'nothing waiting or fuzzy' }), ...END()], { state: 'done', endedAt: T })
    await open('/fetch/a')
    await says('There was nothing to do')
    expect(screen.queryByText('The fetch is finished')).toBeNull()
  })

  it('that found none of the projects says that, and not that they have no strings', async () => {
    put([...LIST.slice(0, 2), ...['koji', 'wp-plugins/woo', 'yoast'].map((input) => checked(input, { state: 'not-found', reason: 'x' })), ...END()], { state: 'done', endedAt: T })
    await open('/fetch/a')
    await says('No project was found')
    expect(text()).not.toContain('has strings of this kind')
  })

  it('that was stopped or broke off leaves no project going', async () => {
    put([...GOING, { type: 'stopping', at: T }], { state: 'stopped', endedAt: T })
    await open('/fetch/a')
    await says('The fetch was stopped')
    expect(states()).toMatchObject({ koji: expect.stringContaining('Finished'), 'wp-plugins/woo': expect.stringContaining('Stopped') })
    cleanup()
    put(LIST, { state: 'lost', endedAt: T })
    await open('/fetch/a')
    await says('The fetch broke off')
    expect(states()).toMatchObject({ koji: 'Not started: ' })
  })

  it('that never began says why', async () => {
    put([{ type: 'error', message: 'Your rules file cannot be read.' }, { type: 'exit', code: 1 }], { state: 'failed', endedAt: T })
    await open('/fetch/a')
    await says('Your rules file cannot be read.')
    expect(screen.queryByRole('grid', { name: 'Projects' })).toBeNull()
  })

  it('of another kind is not shown as one', async () => {
    server.put({ id: 'r', kind: 'review' })
    await open('/fetch/r')
    await says('There is no such fetch')
  })
})
