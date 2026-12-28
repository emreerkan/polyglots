import { configuredLocale } from '../../config.js'
import { markAsked, migrateTuiState, pushRecent, recordStep, type TuiState } from '../../tui/state.js'
import type { Locale } from '../../types.js'
import { localeDisplayName, localeId, resolveLocale, wpCodeOf, WPORG_LOCALES } from '../../wporg/locales.js'
import type { LocaleInfo, LocalesAnswer } from '../api-types.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'

// Owner: Setup.
// The list of locales and the change from one to another, for the setup and
// for the settings. An id of the list is all it takes, so every value has passed
// what `config set` checks.
// It is registered in index.ts already, so that work needs no other file here.

const LOCALES: readonly LocaleInfo[] = WPORG_LOCALES.map(({ wp, slug, set }) => {
  const id = localeId(slug, set)
  return { id, wp, name: localeDisplayName(id) }
})

/** What the page is told of a locale, whichever way it is written. Undefined for one that translate.wordpress.org does not list. */
export function infoOf(locale: string | undefined): LocaleInfo | undefined
export function infoOf(locale: Locale): LocaleInfo
export function infoOf(locale: string | undefined): LocaleInfo | undefined {
  const id = locale === undefined ? undefined : resolveLocale(locale)?.id
  return id === undefined ? undefined : { id, wp: wpCodeOf(id) ?? id, name: localeDisplayName(id) }
}

const localeNow = (services: Services): Locale | undefined => {
  try {
    return configuredLocale(services.loadConfig())
  } catch {
    // The page is told of a broken config elsewhere.
    return undefined
  }
}

/** Changes what the terminal app and the setup remember, on the file as it is now: both can write it. */
export function changeTuiState(services: Services, patch: (state: TuiState) => TuiState): void {
  const next = patch(migrateTuiState(services.loadTuiState(), localeNow(services)))
  try {
    services.saveTuiState(next)
  } catch {
    // As in the terminal app: where the setup was left is worth less than the
    // step that was just taken, which is saved already.
  }
}

function answer(services: Services): LocalesAnswer {
  const current = localeNow(services)
  return { locales: [...LOCALES], recent: services.loadTuiState().recentLocales, ...(current === undefined ? {} : { current }) }
}

function choose({ services, body }: RequestContext): LocalesAnswer {
  const wanted = (body as { locale?: unknown } | null | undefined)?.locale
  const id = LOCALES.find((locale) => locale.id === wanted)?.id
  if (id === undefined) throw new ApiError(400, 'translate.wordpress.org has no such locale.')
  // Before the save, which quotes a file that is broken in what it says of it.
  const before = configuredLocale(readConfig(services))
  services.saveConfig({ defaultLocale: id })
  // As the terminal app does it: the one that is left stays within reach, and
  // the setup of the new one is not offered once more, since this is it, or
  // the settings, which say what the new one lacks and lead to the setup.
  changeTuiState(services, (state) => {
    const left = before === undefined ? state.recentLocales : pushRecent(state.recentLocales, before)
    return recordStep(markAsked({ ...state, recentLocales: pushRecent(left, id) }, id), id, 'confirmed', 'locale')
  })
  services.changes.tell('settings')
  services.changes.tell('setup')
  return answer(services)
}

export const routes: Route[] = [
  { method: 'GET', path: '/api/locales', handler: ({ services }) => answer(services) },
  { method: 'PUT', path: '/api/locale', handler: choose },
]
