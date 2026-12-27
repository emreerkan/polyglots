import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { headerLanguageOtherThan } from '../../cli/locale.js'
import { importGlossaryCsv } from '../../commands/glossary-import.js'
import { findRulesEntry, findTmEntry, type Manifest } from '../../data/manifest.js'
import { GlossaryCsvError, readGlossaryCsv } from '../../glossary/csv.js'
import { rulesPublished, tmListed } from '../../tui/setup.js'
import { recordStep, type SetupStep } from '../../tui/state.js'
import type { Locale } from '../../types.js'
import { resolveLocale, splitLocale } from '../../wporg/locales.js'
import type { DraftEngine, PublishedAnswer, SetupAnswer, SetupWorks } from '../api-types.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import type { Services } from '../services.js'
import { changeTuiState, infoOf } from './locales.js'
import { askManifest, clientWith } from './setup-published.js'
import { cancelReviewer, checkReviewers, chooseReviewer, connectReviewer, reviewersOf } from './setup-reviewers.js'
import { SetupFailure, startWork, worksOf } from './setup-works.js'
import { readSetup } from './system.js'

// Owner: Setup.
// The wizard's steps.
// It is registered in index.ts already, so that work needs no other file here.
//
// The steps, what each does and what is written down of it are those of the
// terminal app (src/tui/screens/Wizard.tsx), in the same two files, so that a
// setup begun in one goes on in the other.

async function answer(services: Services): Promise<SetupAnswer> {
  const { config, secrets, locale, glossary = 0, memory = 0, hasRules, setup, problem } = await readSetup(services)
  return {
    setup,
    glossaryTerms: glossary,
    memoryStrings: memory,
    hasRules,
    draftEngine: config.defaultDraftEngine,
    keys: { deepl: Boolean(secrets.DEEPL_API_KEY), openai: Boolean(secrets.OPENAI_API_KEY) },
    usageAnswered: config.usageStats !== undefined,
    ...(locale === undefined ? {} : { locale: infoOf(locale) }),
    ...(problem === undefined ? {} : { problem }),
  }
}

const asked = (body: unknown): Record<string, unknown> => (typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {})

/** The value when it is one of these. A value of the page is never used otherwise. */
function oneOf<T extends string>(value: unknown, list: readonly T[], name: string): T {
  const found = list.find((one) => one === value)
  if (found === undefined) throw new ApiError(400, `${name} must be one of: ${list.join(', ')}.`)
  return found
}

/** A change that is done at once: it is made, told, and answered with what is set up now. */
const change =
  (what: 'setup' | 'settings', work: (services: Services, body: Record<string, unknown>) => void | Promise<void>) =>
  async ({ services, body }: RequestContext): Promise<SetupAnswer> => {
    await work(services, asked(body))
    if (what === 'settings') services.changes.tell('settings')
    services.changes.tell('setup')
    return answer(services)
  }

function localeOf(services: Services): Locale {
  const locale = infoOf(services.loadConfig().defaultLocale)?.id
  if (locale === undefined) throw new ApiError(409, 'Choose your locale first.')
  return locale
}

const record = (services: Services, locale: Locale | undefined, kind: 'confirmed' | 'skipped', step: SetupStep): void =>
  changeTuiState(services, (state) => recordStep(state, locale, kind, step))

/**
 * A run asks for the glossary and the rules at its start and keeps its
 * verdicts under them. Changed under it, what it has paid for is lost, which
 * is why the terminal app syncs nothing by itself while one goes.
 */
function refuseDuringRun(services: Services): void {
  if (services.jobs.running() === 0 && services.liveRunCount() === 0) return
  throw new ApiError(409, 'A run is going, and this would change what it works with. Wait for it to end, or stop it.')
}

/** The path of a file that was added, when it has one of these endings. */
function pathOf(services: Services, body: Record<string, unknown>, endings: readonly string[]): string {
  const path = services.files.pathOf(body.fileId)
  if (!endings.includes(extname(path).toLowerCase())) throw new ApiError(400, `Choose a file that ends in ${endings.join(' or ')}.`)
  return path
}

// --- What is published ---

function publishedFor(manifest: Manifest, locale: Locale): PublishedAnswer {
  const rules = rulesPublished(manifest, locale)
  const read = <T>(find: () => T): T | undefined => {
    try {
      return find()
    } catch {
      // Listed, and not as it should be. It is offered all the same, as in the
      // terminal app: the fetch says what is wrong, where a step that never
      // appears says nothing.
      return undefined
    }
  }
  const memory = tmListed(manifest, locale) ? (read(() => findTmEntry(manifest, locale)) ?? { units: 0, projects: [], bytes: 0, built: '' }) : undefined
  return {
    answered: true,
    rules,
    maintainers: rules === 'none' ? [] : (read(() => findRulesEntry(manifest, locale))?.maintainers ?? []),
    ...(memory === undefined ? {} : { memory: { strings: memory.units, projects: memory.projects.length, bytes: memory.bytes, builtAt: memory.built } }),
  }
}

async function published({ services }: RequestContext): Promise<PublishedAnswer> {
  const locale = localeOf(services)
  let manifest: Manifest
  try {
    manifest = await askManifest(services)
  } catch {
    return { answered: false }
  }
  return publishedFor(manifest, locale)
}

// --- The long work ---

function glossary({ services, body }: RequestContext): SetupWorks {
  const locale = localeOf(services)
  const given = asked(body)
  const from = oneOf(given.from, ['wporg', 'file'] as const, 'from')
  refuseDuringRun(services)
  const about = { locale, from }
  if (from === 'wporg') {
    return startWork(services, 'glossary', about, async () => {
      const { entries, removed } = await services.syncGlossary({ locale })
      record(services, locale, 'confirmed', 'glossary')
      return {
        ...about,
        terms: entries,
        removed: removed.map(({ term, local, wporg }) => ({ term, ...(local ? { mine: local.translation } : {}), theirs: wporg.map((one) => one.translation) })),
      }
    })
  }
  const file = pathOf(services, given, ['.csv'])
  return startWork(services, 'glossary', about, async () => {
    const result = await importCsv(file, locale)
    record(services, locale, 'confirmed', 'glossary')
    return { ...about, terms: result, removed: [] }
  })
}

/**
 * Adds the terms of a file. The command goes on when the file names another
 * language and says so afterwards, to a person who gave the locale by hand.
 * Here nobody did, and a German glossary among the Turkish terms would be in
 * every prompt, so it is refused before anything is written.
 */
async function importCsv(file: string, locale: Locale): Promise<number> {
  let header: string
  try {
    header = readGlossaryCsv(await readFile(file, 'utf8')).headerLocale
  } catch (err) {
    throw err instanceof GlossaryCsvError ? new SetupFailure('unreadable') : err
  }
  const named = resolveLocale(header)
  if (named !== undefined && named.slug !== splitLocale(locale).slug) throw new SetupFailure('other-locale')
  try {
    const { replaced, added } = await importGlossaryCsv({ file, locale })
    if (replaced + added === 0) throw new SetupFailure('empty')
    return replaced + added
  } catch (err) {
    // Every row that cannot be used is in the message, with its text.
    throw err instanceof Error && / has problems, so nothing was imported/.test(err.message) ? new SetupFailure('unreadable') : err
  }
}

/** Lets the server answer whoever waits. An import has the only thread there is. */
const letOthers = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

function memory({ services, body }: RequestContext): SetupWorks {
  const locale = localeOf(services)
  const given = asked(body)
  const from = oneOf(given.from, ['published', 'file'] as const, 'from')
  const about = { locale, from }
  if (from === 'published') {
    return startWork(services, 'memory', about, async (say) => {
      const client = clientWith(services, await askManifest(services))
      const plan = await services.planTmFetch(locale, client)
      const { units, added } = await services.runTmFetch(plan, client, {
        onProgress: (now) => {
          if (now.phase === 'importing') say({ ...about, done: now.done, total: now.total })
          return letOthers()
        },
      })
      record(services, locale, 'confirmed', 'memory')
      return { ...about, strings: units, added }
    })
  }
  const file = pathOf(services, given, ['.tmx', '.po'])
  return startWork(services, 'memory', about, async () => {
    // A .tmx names the language of each string, and only the locale's are
    // taken. A .po names one for all of them, which the import does not look at.
    if (extname(file).toLowerCase() === '.po' && (await headerLanguageOtherThan(file, locale)) !== undefined) throw new SetupFailure('other-locale')
    await letOthers()
    const { entries } = await services.importTmx([file], { locale })
    if (entries === 0) throw new SetupFailure('empty')
    record(services, locale, 'confirmed', 'memory')
    return { ...about, strings: entries }
  })
}

function rules({ services }: RequestContext): SetupWorks {
  const locale = localeOf(services)
  refuseDuringRun(services)
  return startWork(services, 'rules', { locale }, async () => {
    const plan = await services.planRulesFetch(locale, clientWith(services, await askManifest(services)))
    // Anything but new is a file of the person's own, which only they replace.
    if (plan.state === 'new') await services.writeRulesFetch(plan)
    record(services, locale, 'confirmed', 'rules')
    return { locale }
  })
}

// --- The drafts ---

const ENGINES: readonly DraftEngine[] = ['deepl', 'openai', 'local', 'none']
const KEYS = { deepl: 'DEEPL_API_KEY', openai: 'OPENAI_API_KEY' } as const
// No key is near it, and a whole file that was pasted is.
const LONGEST_KEY = 1000

function saveKey(services: Services, body: Record<string, unknown>): void {
  const engine = oneOf(body.engine, ['deepl', 'openai'] as const, 'engine')
  const key = typeof body.key === 'string' ? body.key.trim() : ''
  if (key === '') throw new ApiError(400, 'Paste the key first.')
  if (key.length > LONGEST_KEY || /\s/.test(key)) throw new ApiError(400, 'This is not a key. Copy only the key itself, and paste it again.')
  try {
    services.saveSecret(KEYS[engine], key)
  } catch {
    // Not the reason, which could quote what was given.
    throw new ApiError(500, 'The key could not be saved.')
  }
}

export const routes: Route[] = [
  { method: 'GET', path: '/api/setup', handler: ({ services }) => answer(services) },
  { method: 'GET', path: '/api/setup/works', handler: ({ services }) => worksOf(services) },
  { method: 'GET', path: '/api/setup/published', handler: published },

  { method: 'GET', path: '/api/setup/reviewers', handler: ({ services }) => reviewersOf(services) },
  { method: 'POST', path: '/api/setup/reviewers/check', handler: ({ services }) => checkReviewers(services) },
  {
    method: 'POST',
    path: '/api/setup/reviewers/connect',
    handler: async ({ services, body }) => {
      await connectReviewer(services, asked(body), () => {
        record(services, undefined, 'confirmed', 'provider')
        services.changes.tell('settings')
      })
      return worksOf(services)
    },
  },
  {
    method: 'POST',
    path: '/api/setup/reviewers/cancel',
    handler: ({ services }) => {
      cancelReviewer(services)
      return worksOf(services)
    },
  },
  {
    method: 'PUT',
    path: '/api/setup/reviewer',
    handler: change('settings', async (services, { reviewer }) => {
      await chooseReviewer(services, reviewer)
      record(services, undefined, 'confirmed', 'provider')
    }),
  },

  {
    method: 'PUT',
    path: '/api/setup/drafts',
    handler: change('settings', (services, { engine }) => {
      services.saveConfig({ defaultDraftEngine: oneOf(engine, ENGINES, 'engine') })
      record(services, undefined, 'confirmed', 'keys')
    }),
  },
  { method: 'PUT', path: '/api/setup/key', handler: change('settings', saveKey) },

  { method: 'POST', path: '/api/setup/glossary', handler: glossary },
  { method: 'POST', path: '/api/setup/memory', handler: memory },
  { method: 'POST', path: '/api/setup/rules', handler: rules },

  {
    // The two that count as done when the person does not want them.
    method: 'POST',
    path: '/api/setup/skip',
    handler: change('setup', (services, { step }) => {
      const skipped = oneOf(step, ['keys', 'memory'] as const, 'step')
      record(services, skipped === 'memory' ? localeOf(services) : undefined, 'skipped', skipped)
    }),
  },
  {
    method: 'PUT',
    path: '/api/setup/usage',
    handler: change('settings', (services, { share }) => {
      if (typeof share !== 'boolean') throw new ApiError(400, 'share must be true or false.')
      services.saveConfig({ usageStats: share })
    }),
  },
  {
    method: 'POST',
    path: '/api/setup/finish',
    handler: change('setup', (services) => changeTuiState(services, (state) => ({ ...state, wizard: { ...state.wizard, dismissed: true } }))),
  },
]
