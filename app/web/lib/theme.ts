import { useSyncExternalStore } from 'react'
import { currentTheme, followTheme, type Theme } from './theme-store.js'

export { applyStoredTheme, setTheme, THEME_KEY, THEMES, type Theme } from './theme-store.js'

/** The person's choice, not what it comes to: 'auto' stays 'auto'. */
export function useTheme(): Theme {
  return useSyncExternalStore(followTheme, currentTheme)
}
