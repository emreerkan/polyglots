import { rulesPublished, tmListed } from '../../tui/setup.js'
import { localeWizard, markMemoryUnfinished, migrateTuiState, recordStep, type SetupStep } from '../../tui/state.js'
import type { Locale } from '../../types.js'
import { resolveLocale } from '../../wporg/locales.js'
import type { LocalePart, PartState } from '../api-types.js'
import type { Services } from '../services.js'
import { askManifest, clientWith, freshManifest, knownManifest } from './setup-published.js'
import { beginWhenFree, dropWaiting, problemOf, SetupCancelled, SetupFailure, startWork, waitingOf, worksOf } from './setup-works.js'
import { changeTuiState, localeNow } from './tui-state.js'

// The glossary, the memory and the rules of a locale, from where each is
// published. The choice of a locale begins them by itself, since a person who
// is new here cannot judge any of the three and each has one sensible answer.
// The buttons that ask for one of them again go through the same functions.

export const LOCALE_PARTS: readonly LocalePart[] = ['glossary', 'memory', 'rules']

export const record = (services: Services, locale: Locale | undefined, kind: 'confirmed' | 'skipped', step: SetupStep): void =>
  changeTuiState(services, (state) => recordStep(state, locale, kind, step))

/** Whether any run goes, here or in a terminal. One that cannot be told counts as one. */
export const isRunGoing = (services: Services): boolean => services.jobs.running() > 0 || services.liveRunCount() !== 0

/**
 * A run asks for the glossary and the rules at its start and keeps its
 * verdicts under them. Changed under it, what it has paid for is lost. Asked
 * again after a download, since a run can have started meanwhile.
 */
export function failDuringRun(services: Services): void {
  if (isRunGoing(services)) throw new SetupFailure('run-going')
}

/** A download that has ended after the server was told to stop writes nothing any more. */
function endIfStopped(signal: AbortSignal): void {
  if (signal.aborted) throw new SetupCancelled()
}

const answersOf = (services: Services, locale: Locale) => localeWizard(migrateTuiState(services.loadTuiState(), locale), locale)

/**
 * Whether the memory of a locale is only a part of what is published. It is
 * written in pieces, each for good, so a number of strings says nothing of it.
 * On the disk and not beside the works, which know of the last locale only and
 * end with the server.
 */
export const isMemoryUnfinished = (services: Services, locale: Locale): boolean => answersOf(services, locale).memoryUnfinished === true

const HAS: Record<LocalePart, (services: Services, locale: Locale) => boolean> = {
  glossary: (services, locale) => (services.glossaryCount(locale) ?? 0) > 0,
  memory: (services, locale) => (services.memoryCount(locale) ?? 0) > 0 && !isMemoryUnfinished(services, locale),
  rules: (services, locale) => services.hasLocaleRules(locale),
}

/** isFirst: only where there is none yet, which is asked again when the answer is here. */
export interface FetchOptions {
  isFirst?: boolean
}

export function fetchGlossary(services: Services, locale: Locale, { isFirst = false }: FetchOptions = {}): void {
  const about = { locale, from: 'wporg' } as const
  startWork(services, 'glossary', about, async (_say, signal) => {
    failDuringRun(services)
    const preview = await services.previewGlossarySync({ locale }).catch((err: unknown) => {
      if (problemOf(err) === 'nothing-there') absent.set(services, { ...absent.get(services), [locale]: Date.now() })
      throw err
    })
    endIfStopped(signal)
    // Terms that somebody has written meanwhile would be compared with a
    // glossary they have never seen, and could be removed for it.
    if (isFirst && HAS.glossary(services, locale)) throw new SetupCancelled()
    failDuringRun(services)
    const { entries, removed } = services.applyGlossarySync(preview)
    record(services, locale, 'confirmed', 'glossary')
    return {
      ...about,
      terms: entries,
      removed: removed.map(({ term, local, wporg }) => ({ term, ...(local ? { mine: local.translation } : {}), theirs: wporg.map((one) => one.translation) })),
    }
  })
}

// When translate.wordpress.org was found to have no glossary for a locale. What
// polyglots-data lacks is in the manifest, which is kept as well.
const absent = new WeakMap<Services, Record<Locale, number>>()
// A team that begins one today finds it here today.
const ABSENT_MS = 60 * 60_000

/** Whether it is known that a fetch would find nothing, so that nobody is asked and nothing is said to be on its way. */
function isKnownAbsent(services: Services, locale: Locale, part: LocalePart): boolean {
  if (part === 'glossary') return Date.now() - (absent.get(services)?.[locale] ?? 0) < ABSENT_MS
  const manifest = freshManifest(services)
  return manifest !== undefined && !(part === 'memory' ? tmListed(manifest, locale) : rulesPublished(manifest, locale) === 'maintained')
}

/** It adds what is not there, and changes nothing that is. */
export function fetchMemory(services: Services, locale: Locale): void {
  const about = { locale, from: 'published' } as const
  startWork(services, 'memory', about, async (say, signal) => {
    const manifest = await askManifest(services)
    if (!tmListed(manifest, locale)) throw new SetupFailure('nothing-there')
    const client = clientWith(services, manifest)
    const plan = await services.planTmFetch(locale, client)
    const mark = (isUnfinished: boolean): void => changeTuiState(services, (state) => markMemoryUnfinished(state, locale, isUnfinished))
    const wasUnfinished = isMemoryUnfinished(services, locale)
    const before = services.memoryCount(locale) ?? 0
    // Before the first piece, and not when it fails: the server can be ended
    // without a chance to say so.
    mark(true)
    const { units, added } = await services
      .runTmFetch(plan, client, {
        signal,
        onProgress: (now) => {
          if (now.phase === 'importing') say({ ...about, done: now.done, total: now.total })
        },
      })
      .catch((err: unknown) => {
        // A download that never arrived has changed nothing.
        if (!wasUnfinished && (services.memoryCount(locale) ?? 0) === before) mark(false)
        throw err
      })
    mark(false)
    record(services, locale, 'confirmed', 'memory')
    return { ...about, strings: units, added }
  })
}

/**
 * Without isFirst a draft is taken too, for a person who has read that it is
 * one. By itself it is not what somebody without rules should begin with, and
 * the terminal app and the command leave it out as well.
 */
export function fetchRules(services: Services, locale: Locale, { isFirst = false }: FetchOptions = {}): void {
  startWork(services, 'rules', { locale }, async (_say, signal) => {
    failDuringRun(services)
    const manifest = await askManifest(services)
    if (isFirst && rulesPublished(manifest, locale) !== 'maintained') throw new SetupFailure('nothing-there')
    const plan = await services.planRulesFetch(locale, clientWith(services, manifest))
    endIfStopped(signal)
    // Anything but new is a file of the person's own, which only they replace.
    if (plan.state === 'new') {
      failDuringRun(services)
      await services.writeRulesFetch(plan)
    }
    record(services, locale, 'confirmed', 'rules')
    return { locale }
  })
}

const FETCH: Record<LocalePart, (services: Services, locale: Locale, options: FetchOptions) => void> = { glossary: fetchGlossary, memory: fetchMemory, rules: fetchRules }

/** Whether the person has said that they do without the memory. */
const isDeclined = (services: Services, locale: Locale, part: LocalePart): boolean =>
  answersOf(services, locale).skipped.includes(part)

/** The last fetch of this part, when it was for this locale and failed. Not the reading of a file: that is told where the file was given. */
function failureOf(services: Services, locale: Locale, part: LocalePart) {
  const work = worksOf(services)[part]
  return work?.state === 'failed' && work.locale === locale && !('from' in work && work.from === 'file') ? work.problem : undefined
}

/**
 * Begins to fetch what this computer has none of for the locale, and gives
 * which these are. Nothing that is there is touched, and nobody waits: what
 * cannot begin yet, for the same part of another locale that goes on or for a
 * file that is read into the database, begins when that has ended.
 *
 * Asked for twice it goes on once. A locale that was chosen since takes the
 * place of one that still waits; what goes on for another is let end, and is
 * there when the person comes back to that one.
 */
export function getMissing(services: Services, locale: Locale): LocalePart[] {
  for (const part of LOCALE_PARTS) dropWaiting(services, part)
  return LOCALE_PARTS.filter((part) => {
    const isGoing = isUnderWay(services, locale, part)
    if (!isGoing && (HAS[part](services, locale) || isDeclined(services, locale, part) || isKnownAbsent(services, locale, part))) return false
    if (!isGoing) begin(services, locale, part, () => !HAS[part](services, locale))
    return true
  })
}

/**
 * The same for one part that the person asks for: also a memory that they had
 * declined, or one that broke off when a piece of it was in already.
 */
export function getPart(services: Services, locale: Locale, part: LocalePart): void {
  if (isUnderWay(services, locale, part) || waitingOf(services)[part] === locale) return
  if (!HAS[part](services, locale)) begin(services, locale, part, () => !HAS[part](services, locale))
}

/** Goes on with a memory that broke off with the server before this one, for the locale of now. That of another is finished when it is chosen. */
export function finishParts(services: Services): void {
  const locale = resolveLocale(localeNow(services) ?? '')?.id
  if (locale !== undefined && isMemoryUnfinished(services, locale) && !isDeclined(services, locale, 'memory')) getPart(services, locale, 'memory')
}

/** isWanted is asked again when its turn has come: a file can have brought it by then. */
function begin(services: Services, locale: Locale, part: LocalePart, isWanted: () => boolean): void {
  beginWhenFree(services, part, locale, () => {
    if (isWanted()) FETCH[part](services, locale, { isFirst: true })
  })
}

function isUnderWay(services: Services, locale: Locale, part: LocalePart): boolean {
  const work = worksOf(services)[part]
  return work?.state === 'running' && work.locale === locale
}

/** The parts that are fetched or added now, or will be next. */
export const comingFor = (services: Services, locale: Locale): LocalePart[] =>
  LOCALE_PARTS.filter((part) => isUnderWay(services, locale, part) || waitingOf(services)[part] === locale)

/** How each part of a locale stands. The one place that says so, so that two windows, and one that was loaded again, show the same. */
export function partsOf(services: Services, locale: Locale): Record<LocalePart, PartState> {
  const manifest = knownManifest(services)
  const stateOf = (part: LocalePart): PartState => {
    const work = worksOf(services)[part]
    if (work?.state === 'running' && work.locale === locale) {
      return { state: 'running', ...('done' in work && work.done !== undefined ? { done: work.done } : {}), ...('total' in work && work.total !== undefined ? { total: work.total } : {}) }
    }
    if (waitingOf(services)[part] === locale) return { state: 'waiting' }
    if (HAS[part](services, locale)) {
      return part === 'rules' ? { state: 'here' } : { state: 'here', count: (part === 'glossary' ? services.termCount(locale) : services.memoryCount(locale)) ?? 0 }
    }
    const problem = failureOf(services, locale, part)
    const isIncomplete = part === 'memory' && isMemoryUnfinished(services, locale)
    // Before what was declined: whoever has asked for it since wants to know.
    if (problem !== undefined && problem !== 'nothing-there') return { state: 'failed', problem, ...(isIncomplete ? { isIncomplete } : {}) }
    if (isDeclined(services, locale, part)) return { state: 'declined' }
    if (isIncomplete) return { state: 'incomplete' }
    const published = manifest === undefined || part === 'glossary' ? undefined : part === 'memory' ? tmListed(manifest, locale) : rulesPublished(manifest, locale)
    if (published === 'draft') return { state: 'none', hasDraft: true }
    if (problem === 'nothing-there' || (part === 'glossary' && isKnownAbsent(services, locale, part)) || published === 'none' || published === false) return { state: 'none' }
    return { state: 'missing' }
  }
  return { glossary: stateOf('glossary'), memory: stateOf('memory'), rules: stateOf('rules') }
}
