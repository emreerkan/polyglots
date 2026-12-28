import { configuredLocale } from '../../config.js'
import { migrateTuiState, type TuiState } from '../../tui/state.js'
import type { Locale } from '../../types.js'
import type { Services } from '../services.js'

/** The locale of the settings, or undefined for none, and for settings that cannot be read: the page is told of those elsewhere. */
export const localeNow = (services: Services): Locale | undefined => {
  try {
    return configuredLocale(services.loadConfig())
  } catch {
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
