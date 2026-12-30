import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { main, type CliDeps } from '../../src/cli.js'
import type { Fetched, Ready, Resolution } from '../../src/commands/fetch.js'
import type { ReviewOptions } from '../../src/commands/review.js'
import type { TranslateOptions, TranslateSummary } from '../../src/commands/translate.js'
import type { ProjectRef } from '../../src/wporg/projects.js'
import type { ReviewSummary } from '../../src/types.js'
import type { RunControl, RunState } from '../../src/run-control.js'
import type { ModelCheck } from '../../src/draft/discover.js'

function sink() {
  return {
    isTTY: false,
    text: '',
    write(chunk: string) {
      this.text += chunk
      return true
    },
  }
}

function stdinWith(input: string | undefined, isTTY: boolean) {
  const stream = new PassThrough() as PassThrough & { isTTY?: boolean }
  stream.isTTY = isTTY
  if (input !== undefined) stream.write(input)
  stream.end()
  return stream
}

const reviewSummary = (file: string, patch: Partial<ReviewSummary> = {}): ReviewSummary => ({
  file,
  locale: 'tr',
  total: 20,
  skipped: 0,
  reviewed: 20,
  problems: 3,
  needsReview: 0,
  approvable: 17,
  unreviewed: 0,
  repaired: 2,
  written: 3,
  pending: 0,
  byRule: {},
  byGroup: {},
  problemsFile: file.replace(/\.po$/, '-repaired.po'),
  ...patch,
})

const translateSummary = (file: string): TranslateSummary => ({
  file,
  total: 10,
  pending: 4,
  fromTm: 1,
  translated: 3,
  fuzzy: 0,
  skipped: 0,
})

let home: string
let savedEnv: NodeJS.ProcessEnv

beforeEach(async () => {
  savedEnv = { ...process.env }
  home = await mkdtemp(join(tmpdir(), 'polyglots-cli-fetch-'))
  process.env.POLYGLOTS_HOME = home
  // Named rather than assumed: polyglots has no default locale.
  await mkdir(join(home, 'config'), { recursive: true })
  await writeFile(join(home, 'config', 'config.json'), JSON.stringify({ defaultLocale: 'tr' }))
  process.env.DEEPL_API_KEY = 'dpl-test-key-0123456789:fx'
})

afterEach(async () => {
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key]
  Object.assign(process.env, savedEnv)
  await rm(home, { recursive: true, force: true })
})

// Resolves every slug except "missing" and "quiet" (nothing waiting), and
// fetches every ready one except "broken".
function fakeWporg() {
  const resolved: ProjectRef[][] = []
  const resolveProjects: CliDeps['resolveProjects'] = async (refs) => {
    resolved.push(refs)
    return refs.map((r): Resolution => {
      if (r.slug === 'missing') return { input: r.slug, state: 'not-found', reason: 'no theme or plugin' }
      if (r.slug === 'quiet') return { input: r.slug, state: 'empty', reason: 'nothing waiting or fuzzy' }
      return { input: r.slug, state: 'ready', type: 'wp-themes', slug: r.slug, count: 5 }
    })
  }
  const fetchOpts: Array<{ outDir: string; force?: boolean }> = []
  const fetchProjects: CliDeps['fetchProjects'] = async (ready: Ready[], opts) => {
    fetchOpts.push({ outDir: opts.outDir, ...(opts.force === undefined ? {} : { force: opts.force }) })
    return ready.map(
      (p): Fetched =>
        p.slug === 'broken'
          ? { input: p.input, state: 'failed', reason: 'export answered 500' }
          : { input: p.input, state: 'fetched', file: join(opts.outDir, `wp-themes-${p.slug}-tr.po`) },
    )
  }
  return { resolveProjects, fetchProjects, resolved, fetchOpts }
}

// Finds nothing: a project that is not found must not search WordPress.org here.
const projectSearch: NonNullable<CliDeps['projectSearch']> = {
  kept: () => undefined,
  search: async () => ({ listed: [], plugins: [], themes: [], failed: [] }),
}

async function run(argv: string[], deps: Omit<CliDeps, 'streams'> & { stdin?: ReturnType<typeof stdinWith> } = {}) {
  const stdout = sink()
  const stderr = sink()
  const { stdin, ...rest } = deps
  const code = await main(argv, { env: {}, projectSearch, ...rest, streams: { stdin: stdin ?? stdinWith(undefined, false), stdout, stderr } })
  return { code, stdout: stdout.text, stderr: stderr.text }
}

describe('fetch', () => {
  it('reviews every waiting project with the same database handles', async () => {
    const wporg = fakeWporg()
    const calls: ReviewOptions[] = []
    const r = await run(['fetch', 'koji', 'sydney', '--get', 'waiting', '--out-dir', home], {
      ...wporg,
      reviewFile: async (opts) => {
        calls.push(opts)
        return reviewSummary(opts.file)
      },
    })
    expect(r.code).toBe(0)
    expect(calls.map((c) => c.file)).toEqual([join(home, 'wp-themes-koji-tr.po'), join(home, 'wp-themes-sydney-tr.po')])
    const dbs = new Set<Database.Database | undefined>(calls.map((c) => c.db))
    const jobsDbs = new Set<Database.Database | undefined>(calls.map((c) => c.jobsDb))
    expect(dbs.size).toBe(1)
    expect(jobsDbs.size).toBe(1)
    expect([...dbs][0]).toBeDefined()
    expect([...jobsDbs][0]).toBeDefined()
    // And the same control, so one key stops the whole batch.
    expect(new Set(calls.map((c) => c.control)).size).toBe(1)
  })

  // Every project's run is this process's, so one signal stops them all as
  // stopped. Emitted, not sent: the real one ends the worker.
  it('records a signal during the batch as a stop, then sends it on', async () => {
    const wporg = fakeWporg()
    const order: string[] = []
    await run(['fetch', 'koji', '--get', 'waiting', '--out-dir', home], {
      ...wporg,
      stopOwnRuns: () => (order.push('stop'), 1),
      raiseSignal: (s) => void order.push(`raise ${s}`),
      reviewFile: async (opts) => {
        process.emit('SIGTERM', 'SIGTERM')
        return reviewSummary(opts.file)
      },
    })
    expect(order).toEqual(['stop', 'raise SIGTERM'])
  })

  it('passes review its own options', async () => {
    const wporg = fakeWporg()
    const calls: ReviewOptions[] = []
    await run(['fetch', 'koji', '--get', 'waiting', '--out-dir', home, '--no-ai', '--fresh', '--batch-size', '40'], {
      ...wporg,
      reviewFile: async (opts) => {
        calls.push(opts)
        return reviewSummary(opts.file)
      },
    })
    expect(calls[0]).toMatchObject({ noAi: true, fresh: true, batchSize: 40, locale: 'tr' })
  })

  // Fetch resolves debug mode the way review does, from the flag, the
  // environment or config, and hands it to every run it starts.
  it('passes debug mode from POLYGLOTS_DEBUG to review and from config to translate', async () => {
    const reviews: ReviewOptions[] = []
    await run(['fetch', 'koji', '--get', 'waiting', '--out-dir', home], {
      ...fakeWporg(),
      env: { POLYGLOTS_DEBUG: '1' },
      reviewFile: async (opts) => {
        reviews.push(opts)
        return reviewSummary(opts.file)
      },
    })
    expect(reviews[0]).toMatchObject({ debug: true })

    await writeFile(join(home, 'config', 'config.json'), JSON.stringify({ defaultLocale: 'tr', debug: true }))
    const translations: TranslateOptions[] = []
    await run(['fetch', 'koji', '--get', 'untranslated', '--out-dir', home, '--draft-engine', 'deepl'], {
      ...fakeWporg(),
      translate: async (opts) => {
        translations.push(opts)
        return translateSummary(opts.file)
      },
    })
    expect(translations[0]).toMatchObject({ debug: true })
  })

  // The strings were fetched as untranslated, so there is nothing for --all to
  // re-translate: mode is always pending.
  it('translates untranslated projects in pending mode with translate options', async () => {
    const wporg = fakeWporg()
    const calls: TranslateOptions[] = []
    const r = await run(
      ['fetch', 'koji', '--get', 'untranslated', '--out-dir', home, '--draft-engine', 'deepl', '--batch-size', '30'],
      {
        ...wporg,
        translate: async (opts) => {
          calls.push(opts)
          return translateSummary(opts.file)
        },
      },
    )
    expect(r.code).toBe(0)
    expect(calls[0]).toMatchObject({ mode: 'pending', draftEngine: 'deepl', batchSize: 30 })
    expect(calls[0]!.db).toBeDefined()
    expect(calls[0]!.jobsDb).toBeDefined()
  })

  it('reads names from stdin as well as from the arguments', async () => {
    const wporg = fakeWporg()
    await run(['fetch', 'koji', '--get', 'waiting', '--out-dir', home], {
      ...wporg,
      stdin: stdinWith('sydney\r\nhttps://translate.wordpress.org/locale/tr/default/wp-themes/loose/\n', false),
      reviewFile: async (opts) => reviewSummary(opts.file),
    })
    expect(wporg.resolved[0]!.map((r) => r.slug)).toEqual(['koji', 'sydney', 'loose'])
  })

  it('refuses a run without --get, naming the choices', async () => {
    const r = await run(['fetch', 'koji'], fakeWporg())
    expect(r.code).toBe(2)
    expect(r.stderr).toMatch(/--get.*waiting.*untranslated/)
  })

  it('refuses an unknown --get value', async () => {
    const r = await run(['fetch', 'koji', '--get', 'fuzzy'], fakeWporg())
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('got "fuzzy"')
  })

  it('refuses --parallel above 8 and says why', async () => {
    const r = await run(['fetch', 'koji', '--get', 'waiting', '--parallel', '12'], fakeWporg())
    expect(r.code).toBe(2)
    expect(r.stderr).toMatch(/--parallel.*8/)
  })

  it('refuses a run with no names at all', async () => {
    const r = await run(['fetch', '--get', 'waiting'], fakeWporg())
    expect(r.code).toBe(2)
    expect(r.stderr).toMatch(/no projects/i)
  })

  it('prints how each project resolved before running anything', async () => {
    const wporg = fakeWporg()
    const r = await run(['fetch', 'koji', 'missing', 'quiet', '--get', 'waiting', '--out-dir', home], {
      ...wporg,
      reviewFile: async (opts) => reviewSummary(opts.file),
    })
    const out = r.stdout.replace(/\s+/g, ' ')
    expect(out).toMatch(/koji .*5 waiting/)
    expect(out).toMatch(/missing .*not found/)
    expect(out).toMatch(/quiet .*nothing waiting or fuzzy/)
  })

  it('suggests projects for one that was not found, under its line', async () => {
    const wporg = fakeWporg()
    const search = vi.fn(async () => ({
      listed: [],
      plugins: [{ path: 'wp-plugins/missing-link', type: 'wp-plugins' as const, slug: 'missing-link', name: 'The Missing Link' }],
      themes: [],
      failed: [],
    }))
    const r = await run(['fetch', 'missing', 'quiet', '--get', 'waiting', '--out-dir', home], { ...wporg, projectSearch: { kept: () => undefined, search } })
    expect(r.stdout).toContain('  missing  not found. Did you mean:\n             wp-plugins/missing-link  The Missing Link\n  quiet ')
    expect(r.code).toBe(0)
  })

  it('carries on past failures and ends with the tally and exit 1', async () => {
    const wporg = fakeWporg()
    const r = await run(['fetch', 'koji', 'broken', 'missing', 'boom', '--get', 'waiting', '--out-dir', home], {
      ...wporg,
      reviewFile: async (opts) => {
        if (opts.file.includes('boom')) throw new Error('quota exhausted')
        return reviewSummary(opts.file)
      },
    })
    expect(r.code).toBe(1)
    expect(r.stdout).toContain('✗ Fetched with failures')
    expect(r.stdout).toMatch(/done\s+1/)
    expect(r.stdout).toMatch(/failed\s+2/)
    expect(r.stdout).toMatch(/skipped\s+1/)
    expect(r.stdout).toMatch(/boom.*quota exhausted/)
    expect(r.stdout).toMatch(/broken.*export answered 500/)
  })

  // Each review's message goes back to a different contributor, so every one is
  // printed, not just the last.
  it('prints the requester message of every reviewed project', async () => {
    const wporg = fakeWporg()
    const r = await run(['fetch', 'koji', 'sydney', '--get', 'waiting', '--out-dir', home], {
      ...wporg,
      reviewFile: async (opts) => reviewSummary(opts.file),
    })
    expect(r.stdout.match(/Message for the requester/g)?.length).toBe(2)
  })

  // A plugin request is its code and its readme, from one requester.
  it('prints one requester message for a plugin and its readme', async () => {
    const readmeInput = 'wp-plugins/hello-dolly/stable-readme'
    const r = await run(['fetch', 'hello-dolly', '--get', 'waiting', '--out-dir', home], {
      resolveProjects: async () => [
        { input: 'hello-dolly', state: 'ready', type: 'wp-plugins', slug: 'hello-dolly', branch: 'stable', count: 5 },
        { input: readmeInput, state: 'ready', type: 'wp-plugins', slug: 'hello-dolly', branch: 'stable-readme', count: 2 },
      ],
      fetchProjects: async (ready: Ready[], opts) =>
        ready.map((p): Fetched => ({ input: p.input, state: 'fetched', file: join(opts.outDir, `wp-plugins-${p.slug}-${p.branch!}-tr.po`) })),
      reviewFile: async (opts) => reviewSummary(opts.file),
    })
    expect(r.stdout.match(/Message for the requester/g)?.length).toBe(1)
    expect(r.stdout).toContain(`Message for the requester (hello-dolly + ${readmeInput}):`)
    expect(r.stdout).toContain('in the plugin and another')
  })

  it('reviews the approved strings as approved, and has no message for anyone', async () => {
    const wporg = fakeWporg()
    const calls: ReviewOptions[] = []
    const reviewFile = async (opts: ReviewOptions) => {
      calls.push(opts)
      return reviewSummary(opts.file, { byGroup: { terminology: 2 }, ...(opts.approved ? { approved: true as const } : {}) })
    }
    const r = await run(['fetch', 'koji', '--get', 'approved', '--out-dir', home], { ...wporg, reviewFile })
    expect(r.code).toBe(0)
    expect(calls).toMatchObject([{ approved: true }])
    // The model takes part unless it is told not to, as for what waits.
    expect(calls[0]!.noAi).toBeUndefined()
    expect(r.stdout).toContain('20 reviewed, 3 flagged, 2 repaired')
    expect(r.stdout).not.toContain('Message for the requester')

    await run(['fetch', 'koji', '--get', 'approved', '--no-ai', '--out-dir', home], { ...wporg, reviewFile })
    expect(calls[1]).toMatchObject({ approved: true, noAi: true })
    await run(['fetch', 'koji', '--get', 'waiting', '--out-dir', home], { ...wporg, reviewFile })
    expect(calls[2]).not.toHaveProperty('approved')
  })

  it('saves in the current folder, then in fetchDir once set, and --out-dir wins', async () => {
    const wporg = fakeWporg()
    const deps = { ...wporg, reviewFile: async (opts: ReviewOptions) => reviewSummary(opts.file) }
    await run(['fetch', 'koji', '--get', 'waiting'], deps)
    await writeFile(join(home, 'config', 'config.json'), JSON.stringify({ defaultLocale: 'tr', fetchDir: join(home, 'exports') }))
    await run(['fetch', 'koji', '--get', 'waiting'], deps)
    await run(['fetch', 'koji', '--get', 'waiting', '--out-dir', home], deps)
    expect(wporg.fetchOpts.map((o) => o.outDir)).toEqual([process.cwd(), join(home, 'exports'), home])
  })

  it('passes --force through to the download for translate', async () => {
    const wporg = fakeWporg()
    await run(['fetch', 'koji', '--get', 'untranslated', '--out-dir', home, '--force'], {
      ...wporg,
      translate: async (opts) => translateSummary(opts.file),
    })
    expect(wporg.fetchOpts[0]).toEqual({ outDir: home, force: true })
  })

  it('asks for the readme unless --no-readme says otherwise', async () => {
    const readme: Array<boolean | undefined> = []
    const wporg = fakeWporg()
    const resolveProjects: CliDeps['resolveProjects'] = async (refs, opts) => {
      readme.push(opts.readme)
      return wporg.resolveProjects!(refs, opts)
    }
    const deps = { ...wporg, resolveProjects, reviewFile: async (opts: ReviewOptions) => reviewSummary(opts.file) }
    await run(['fetch', 'koji', '--get', 'waiting', '--out-dir', home], deps)
    await run(['fetch', 'koji', '--get', 'waiting', '--out-dir', home, '--no-readme'], deps)
    expect(readme).toEqual([true, false])
  })

  // A 45-second backoff with nothing on screen looks like a hang.
  it('says when wp.org asked it to wait, and for how long', async () => {
    const wporg = fakeWporg()
    const resolveProjects: CliDeps['resolveProjects'] = async (refs, opts) => {
      opts.onWait?.(15_000, 'https://translate.wordpress.org/locale/tr/default/wp-themes/koji/')
      return wporg.resolveProjects!(refs, opts)
    }
    const r = await run(['fetch', 'koji', '--get', 'waiting', '--out-dir', home], {
      ...wporg,
      resolveProjects,
      reviewFile: async (opts) => reviewSummary(opts.file),
    })
    expect(r.stderr).toMatch(/asked to slow down.*waiting 15s/)
  })
})

// review and translate say these things before a run; fetch runs the same
// jobs, so it has to say them too, and before the first request to wp.org
// rather than after the downloads.
// A long list is minutes of lookups and downloads; stderr says which project
// each one is on as it goes, a line per project down a pipe.
describe('fetch progress', () => {
  it('says which project it checked and downloaded, with a count', async () => {
    const wporg = fakeWporg()
    const resolveProjects: CliDeps['resolveProjects'] = async (refs, opts) => {
      const results = await wporg.resolveProjects!(refs, opts)
      for (const r of results) {
        opts.onProgress?.({ input: r.input, state: 'checking' })
        opts.onProgress?.({ input: r.input, state: 'checked', results: [r] })
      }
      return results
    }
    const fetchProjects: CliDeps['fetchProjects'] = async (ready, opts) => {
      const fetched = await wporg.fetchProjects!(ready, opts)
      for (const f of fetched) {
        opts.onProgress?.({ input: f.input, state: 'downloading' })
        opts.onProgress?.({ input: f.input, state: 'downloaded', result: f })
      }
      return fetched
    }
    const r = await run(['fetch', 'koji', 'missing', 'sydney', '--get', 'waiting', '--out-dir', home], {
      ...wporg,
      resolveProjects,
      fetchProjects,
      reviewFile: async (opts) => reviewSummary(opts.file),
    })
    expect(r.stderr).toMatch(/checked 1\/3 koji\nchecked 2\/3 missing\nchecked 3\/3 sydney\n/)
    expect(r.stderr).toMatch(/downloaded 1\/2 koji: saved\ndownloaded 2\/2 sydney: saved\n/)
  })
})

describe('fetch, before anything is downloaded', () => {
  async function writeConfig(config: Record<string, unknown>): Promise<void> {
    await writeFile(join(home, 'config', 'config.json'), JSON.stringify({ defaultLocale: 'tr', ...config }))
  }

  // Never the real check: no test may send a request to a real local server.
  function fakeCheck(state: ModelCheck['state'] = 'installed') {
    const calls: Array<{ kind?: string; baseUrl: string; model: string }> = []
    const fn: NonNullable<CliDeps['checkLocalModel']> = async (o) => {
      calls.push(o)
      return {
        state,
        kind: o.kind ?? 'ollama',
        baseUrl: o.baseUrl,
        model: o.model,
        ...(state === 'installed' ? {} : { message: `${o.model} is not pulled; run ollama pull ${o.model}` }),
      }
    }
    return { fn, calls }
  }

  // Records what stderr held when wp.org was first asked, so "before" is
  // checked rather than assumed.
  async function runWatched(argv: string[], deps: Omit<CliDeps, 'streams'>) {
    const stdout = sink()
    const stderr = sink()
    const wporg = fakeWporg()
    const seen: string[] = []
    const resolveProjects: CliDeps['resolveProjects'] = async (refs, opts) => {
      seen.push(stderr.text)
      return wporg.resolveProjects!(refs, opts)
    }
    const code = await main(argv, {
      env: {},
      projectSearch,
      ...wporg,
      resolveProjects,
      ...deps,
      streams: { stdin: stdinWith(undefined, false), stdout, stderr },
    })
    return { code, stderr: stderr.text, seen }
  }

  it('says when only the universal checks will run', async () => {
    const r = await runWatched(['fetch', 'koji', '--get', 'waiting', '--out-dir', home, '--locale', 'de'], {
      reviewFile: async (opts) => reviewSummary(opts.file),
    })
    expect(r.seen[0]).toContain('No locale rules for de; only the universal checks run')
  })

  it('checks the local reviewer model and warns when it is missing', async () => {
    await writeConfig({ reviewProvider: 'local' })
    const check = fakeCheck('missing')
    const r = await runWatched(['fetch', 'koji', '--get', 'waiting', '--out-dir', home], {
      reviewFile: async (opts) => reviewSummary(opts.file),
      checkLocalModel: check.fn,
    })
    expect(check.calls).toHaveLength(1)
    expect(r.seen[0]).toContain('Local review is experimental')
    expect(r.seen[0]).toContain('is not pulled')
  })

  it('does not check a local model for a rules-only review', async () => {
    await writeConfig({ reviewProvider: 'local' })
    const check = fakeCheck()
    await runWatched(['fetch', 'koji', '--get', 'waiting', '--out-dir', home, '--no-ai'], {
      reviewFile: async (opts) => reviewSummary(opts.file),
      checkLocalModel: check.fn,
    })
    expect(check.calls).toHaveLength(0)
  })

  it('checks a local draft model before translating, once when it also reviews', async () => {
    await writeConfig({ reviewProvider: 'local' })
    const check = fakeCheck('missing')
    const r = await runWatched(['fetch', 'koji', '--get', 'untranslated', '--out-dir', home, '--draft-engine', 'local'], {
      translate: async (opts) => translateSummary(opts.file),
      checkLocalModel: check.fn,
    })
    expect(check.calls).toHaveLength(1)
    expect(r.seen[0]).toContain('is not pulled')
  })

  it('does not check anything local when an agent reviews', async () => {
    const check = fakeCheck()
    await runWatched(['fetch', 'koji', '--get', 'waiting', '--out-dir', home], {
      reviewFile: async (opts) => reviewSummary(opts.file),
      checkLocalModel: check.fn,
    })
    expect(check.calls).toHaveLength(0)
  })
})

// The fakes above, with the progress the real lookups and downloads send.
function reportingWporg() {
  const wporg = fakeWporg()
  const resolveProjects: CliDeps['resolveProjects'] = async (refs, opts) => {
    const results = await wporg.resolveProjects!(refs, opts)
    for (const r of results) {
      opts.onProgress?.({ input: r.input, state: 'checking' })
      opts.onProgress?.({ input: r.input, state: 'checked', results: [r] })
    }
    return results
  }
  const fetchProjects: CliDeps['fetchProjects'] = async (ready, opts) => {
    const fetched = await wporg.fetchProjects!(ready, opts)
    for (const f of fetched) {
      opts.onProgress?.({ input: f.input, state: 'downloading' })
      opts.onProgress?.({ input: f.input, state: 'downloaded', result: f })
    }
    return fetched
  }
  return { ...wporg, resolveProjects, fetchProjects }
}

type Line = { type: string } & Record<string, unknown>
// Every line must parse: a stray human line on the stream fails here.
const eventsIn = (text: string): Line[] =>
  text
    .split('\n')
    .slice(0, -1)
    .map((line) => {
      const { t: _t, ...event } = JSON.parse(line) as Line
      return event as Line
    })

const reviewing = (id: number): NonNullable<CliDeps['reviewFile']> => async (opts) => {
  const summary = reviewSummary(opts.file)
  opts.onRunStarted?.(id++)
  opts.onProgress!({ type: 'start', file: opts.file, total: 20, reviewable: 20 })
  opts.onProgress!({ type: 'done', summary })
  return summary
}

describe('fetch --json-events', () => {
  it('writes the lookups, the downloads and the batch in order, each naming its project', async () => {
    const r = await run(['fetch', 'koji', 'quiet', 'sydney', '--get', 'waiting', '--out-dir', home, '--json-events'], {
      ...reportingWporg(),
      reviewFile: reviewing(41),
    })
    expect(r).toMatchObject({ code: 0, stderr: '' })
    const events = eventsIn(r.stdout)
    expect(events[0]).toMatchObject({ type: 'job', command: 'fetch' })
    const koji = { input: 'koji', file: join(home, 'wp-themes-koji-tr.po') }
    const sydney = { input: 'sydney', file: join(home, 'wp-themes-sydney-tr.po') }
    const told = events.filter((e) => e.type !== 'job' && e.type !== 'warning')
    expect(told.map((e) => [e.type, e.state, e.input ?? (e.item as { input: string } | undefined)?.input])).toEqual([
      ['projects', undefined, undefined],
      ...['koji', 'quiet', 'sydney'].flatMap((p) => [['check', 'checking', p], ['check', 'checked', p]]),
      ...['koji', 'sydney'].flatMap((p) => [['download', 'downloading', p], ['download', 'downloaded', p]]),
      ...['koji', 'sydney'].flatMap((p) => ['item-start', 'run', 'start', 'done', 'item-end'].map((type) => [type, undefined, p])),
      ['batch-end', undefined, undefined],
      ['exit', undefined, undefined],
    ])
    expect(told).toContainEqual({ type: 'check', input: 'quiet', state: 'checked', results: [expect.objectContaining({ state: 'empty' })] })
    expect(told).toContainEqual({ type: 'download', input: 'koji', state: 'downloaded', result: { ...koji, state: 'fetched' } })
    // Before the first lookup, so a list can be shown whole while it is checked.
    expect(told[0]).toEqual({ type: 'projects', get: 'waiting', locale: 'tr', parallel: 1, inputs: ['koji', 'quiet', 'sydney'] })
    // The whole item, on a run's own events as on the batch's.
    expect(told).toContainEqual({ type: 'run', id: 41, file: koji.file, provider: 'claude', item: koji })
    expect(told).toContainEqual({ type: 'run', id: 42, file: sydney.file, provider: 'claude', item: sydney })
    expect(told).toContainEqual({ type: 'done', summary: reviewSummary(sydney.file), item: sydney })
  })

  it('ends with what the table, the messages and the tally say', async () => {
    const file = join(home, 'events.ndjson')
    const argv = ['fetch', 'koji', 'broken', 'missing', '--get', 'waiting', '--out-dir', home]
    const deps = () => ({ ...reportingWporg(), reviewFile: async (opts: ReviewOptions) => reviewSummary(opts.file, { byGroup: { terminology: 2 } }) })
    const plain = await run(argv, deps())
    const r = await run([...argv, `--json-events=${file}`], deps())
    expect(r).toEqual({ code: plain.code, stdout: '', stderr: '' })
    const [end, exit] = eventsIn(readFileSync(file, 'utf8')).slice(-2)
    expect(exit).toEqual({ type: 'exit', code: 1 })
    expect(end).toMatchObject({
      type: 'batch-end',
      tally: { done: 1, failed: 1, skipped: 1, stopped: 0 },
      rows: [
        { input: 'koji', end: { tally: 'done' } },
        { input: 'broken', end: { tally: 'failed', detail: 'download failed: export answered 500' } },
        { input: 'missing', end: { tally: 'skipped', detail: 'not found' } },
      ],
      replyUnits: [{ inputs: ['koji'] }],
    })
    const [unit] = end!.replyUnits as Array<{ message: string }>
    expect(unit!.message).not.toBe('')
    expect(plain.stdout).toContain(unit!.message)
  })

  it('has nothing to post back for the approved strings', async () => {
    const r = await run(['fetch', 'koji', '--get', 'approved', '--out-dir', home, '--json-events'], {
      ...reportingWporg(),
      reviewFile: async (opts) => reviewSummary(opts.file, { approved: true }),
    })
    const events = eventsIn(r.stdout)
    expect(events).toContainEqual(expect.objectContaining({ type: 'projects', get: 'approved' }))
    expect(events.find((e) => e.type === 'batch-end')).toMatchObject({ tally: { done: 1 }, replyUnits: [] })
  })

  it('has the suggestions for a project it did not find', async () => {
    const link = { path: 'wp-plugins/missing-link', type: 'wp-plugins' as const, slug: 'missing-link', name: 'The Missing Link' }
    const search = async () => ({ listed: [], plugins: [link], themes: [], failed: [] })
    const r = await run(['fetch', 'missing', '--get', 'waiting', '--out-dir', home, '--json-events'], {
      ...fakeWporg(),
      projectSearch: { kept: () => undefined, search },
    })
    expect(eventsIn(r.stdout)).toContainEqual({ type: 'suggested', input: 'missing', projects: [expect.objectContaining({ path: link.path, name: link.name })] })
  })

  it('has a wait wp.org asked for as a warning', async () => {
    const wporg = fakeWporg()
    const r = await run(['fetch', 'koji', '--get', 'waiting', '--out-dir', home, '--json-events'], {
      ...wporg,
      resolveProjects: async (refs, opts) => {
        opts.onWait?.(15_000, 'https://translate.wordpress.org/')
        return wporg.resolveProjects!(refs, opts)
      },
      reviewFile: reviewing(1),
    })
    expect(r.stderr).toBe('')
    expect(eventsIn(r.stdout)).toContainEqual({ type: 'warning', message: expect.stringMatching(/asked to slow down.*waiting 15s/) })
  })

  // commander takes the next word as the flag's optional value.
  it('refuses a project taken for the events file', async () => {
    const wporg = fakeWporg()
    for (const name of ['koji', 'wp/dev', 'https://translate.wordpress.org/locale/tr/default/wp-themes/koji/']) {
      const r = await run(['fetch', '--json-events', name, 'sydney', '--get', 'waiting', '--out-dir', home], wporg)
      expect(r.code).toBe(2)
      expect(r.stderr).toContain(`--json-events cannot write to "${name}"`)
    }
    expect(wporg.resolved).toEqual([])
    expect(existsSync('koji')).toBe(false)
  })
})

describe('fetch --control-file', () => {
  let control: string
  beforeEach(() => void (control = join(home, 'control')))
  const stoppingOnce = (events: Line[]) => expect(events.filter((e) => e.type === 'stopping')).toHaveLength(1)

  // Writes the word from inside the fetch and goes on once it was heard.
  const say = async (word: string, heard: RunState, of: RunControl | undefined) => {
    writeFileSync(control, word)
    await vi.waitFor(() => expect(of?.state).toBe(heard), { timeout: 4_000 })
  }

  it('ends the batch on a stop: the project in progress ends, the others never start', async () => {
    const files: string[] = []
    const deps = () => ({
      ...fakeWporg(),
      reviewFile: async (opts: ReviewOptions) => {
        files.push(opts.file)
        await say('stop', 'stopping', opts.control)
        return reviewSummary(opts.file, { pending: 5 })
      },
    })
    const argv = ['fetch', 'koji', 'sydney', '--get', 'waiting', '--out-dir', home, `--control-file=${control}`]
    const plain = await run(argv, deps())
    expect(plain.code).toBe(3)
    expect(files).toEqual([join(home, 'wp-themes-koji-tr.po')])
    expect(plain.stderr).toContain('Stopping after the current batches.')
    expect(plain.stdout).toMatch(/sydney .*not started/)
    await rm(control)
    const r = await run([...argv, '--json-events'], deps())
    expect(r).toMatchObject({ code: 3, stderr: '' })
    const events = eventsIn(r.stdout)
    stoppingOnce(events)
    expect(events.at(-2)).toMatchObject({ type: 'batch-end', tally: { done: 0, stopped: 2 } })
  })

  // Both are minutes long for a list, and whoever asks for a stop then must
  // not have to wait for every download first.
  it.each(['resolveProjects', 'fetchProjects'] as const)('cancels %s on a stop, and runs nothing', async (phase) => {
    const deps = () => ({
      ...fakeWporg(),
      // As the real ones do: they reject with the signal's reason.
      [phase]: async (_: unknown, opts: { signal?: AbortSignal }) => {
        writeFileSync(control, 'stop')
        await vi.waitFor(() => expect(opts.signal?.aborted).toBe(true), { timeout: 4_000 })
        throw opts.signal!.reason
      },
      reviewFile: async () => {
        throw new Error('nothing may run')
      },
    })
    const argv = ['fetch', 'koji', 'sydney', '--get', 'waiting', '--out-dir', home, `--control-file=${control}`]
    const plain = await run(argv, deps())
    expect(plain.code).toBe(3)
    expect(plain.stdout).toMatch(/koji .*not started/)
    expect(plain.stdout).toMatch(/sydney .*not started/)
    await rm(control)
    const r = await run([...argv, '--json-events'], deps())
    expect(r).toMatchObject({ code: 3, stderr: '' })
    const events = eventsIn(r.stdout)
    stoppingOnce(events)
    expect(events.at(-2)).toMatchObject({ type: 'batch-end', tally: { done: 0, failed: 0, skipped: 0, stopped: 2 } })
  })

  // N-08: what was found out before the stop is still so.
  it('keeps how a lookup ended that was over before the stop', async () => {
    const results: Record<string, Resolution> = {
      gone: { input: 'gone', state: 'not-found', reason: 'no theme or plugin' },
      quiet: { input: 'quiet', state: 'empty', reason: 'nothing waiting or fuzzy' },
      down: { input: 'down', state: 'unreachable', reason: 'answered 500' },
      koji: { input: 'koji', state: 'ready', type: 'wp-themes', slug: 'koji', count: 5 },
    }
    const r = await run(['fetch', ...Object.keys(results), 'sydney', '--get', 'waiting', '--out-dir', home, `--control-file=${control}`, '--json-events'], {
      ...fakeWporg(),
      resolveProjects: async (refs, opts) => {
        for (const { slug } of refs.slice(0, 4)) opts.onProgress?.({ input: slug, state: 'checked', results: [results[slug]!] })
        writeFileSync(control, 'stop')
        await vi.waitFor(() => expect(opts.signal?.aborted).toBe(true), { timeout: 4_000 })
        throw opts.signal!.reason
      },
    })
    const end = eventsIn(r.stdout).at(-2)!
    expect(end).toMatchObject({ type: 'batch-end', tally: { done: 0, failed: 1, skipped: 2, stopped: 2 } })
    expect((end.rows as Array<{ input: string; end: { detail: string } }>).map((row) => [row.input, row.end.detail])).toEqual([
      ['gone', 'not found'], ['quiet', 'nothing waiting or fuzzy'], ['down', 'could not check: answered 500'], ['koji', 'not started'], ['sydney', 'not started'],
    ])
  })

  it('keeps how a download ended that had failed before the stop', async () => {
    const r = await run(['fetch', 'broken', 'koji', 'sydney', '--get', 'waiting', '--out-dir', home, `--control-file=${control}`, '--json-events'], {
      ...fakeWporg(),
      fetchProjects: async (ready, opts) => {
        opts.onProgress?.({ input: 'broken', state: 'downloaded', result: { input: 'broken', state: 'failed', reason: 'export answered 500' } })
        opts.onProgress?.({ input: 'koji', state: 'downloaded', result: { input: 'koji', state: 'fetched', file: join(home, 'koji.po') } })
        writeFileSync(control, 'stop')
        await vi.waitFor(() => expect(opts.signal?.aborted).toBe(true), { timeout: 4_000 })
        throw opts.signal!.reason
      },
    })
    expect(eventsIn(r.stdout).at(-2)).toMatchObject({
      tally: { failed: 1, stopped: 2 },
      rows: [{ end: { detail: 'download failed: export answered 500' } }, { end: { detail: 'not started' } }, { end: { detail: 'not started' } }],
    })
  })

  // N-07: up to 25 seconds of searches that nobody waits for any more.
  it('cancels the suggestions on a stop, and downloads nothing', async () => {
    const wporg = fakeWporg()
    const r = await run(['fetch', 'missing', 'koji', '--get', 'waiting', '--out-dir', home, `--control-file=${control}`, '--json-events'], {
      ...wporg,
      projectSearch: {
        kept: () => undefined,
        search: () => {
          writeFileSync(control, 'stop')
          return new Promise(() => {})
        },
      },
    })
    expect(r.code).toBe(3)
    expect(wporg.fetchOpts).toEqual([])
    expect(eventsIn(r.stdout).at(-2)).toMatchObject({ tally: { skipped: 1, stopped: 1 }, rows: [{ end: { detail: 'not found' } }, { end: { detail: 'not started' } }] })
  })

  it('holds the first project after a pause during the downloads, and says it once', async () => {
    const wporg = fakeWporg()
    const seen: string[] = []
    const file = join(home, 'events.ndjson')
    const r = await run(['fetch', 'koji', '--get', 'waiting', '--out-dir', home, `--control-file=${control}`, `--json-events=${file}`], {
      ...wporg,
      fetchProjects: async (ready, opts) => {
        writeFileSync(control, 'pause')
        // Nothing here can see the control, but its event is in the file.
        await vi.waitFor(() => expect(readFileSync(file, 'utf8')).toContain('"paused"'), { timeout: 4_000 })
        setTimeout(() => {
          seen.push('resume')
          writeFileSync(control, 'resume')
        }, 300)
        return wporg.fetchProjects!(ready, opts)
      },
      reviewFile: async (opts) => {
        seen.push('review')
        return reviewSummary(opts.file)
      },
    })
    expect(r.code).toBe(0)
    expect(seen).toEqual(['resume', 'review'])
    expect(eventsIn(readFileSync(file, 'utf8')).map((e) => e.type).filter((t) => t === 'paused' || t === 'resumed' || t === 'item-start')).toEqual(['paused', 'resumed', 'item-start'])
  })
})
