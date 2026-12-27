import { useSyncExternalStore } from 'react'
import { onStoredElsewhere, readStored, store } from './stored.js'

// Light, dark, or as the system says. The word is on the document as
// data-theme, and web/ui/tokens.css does the rest.
//
// It is put there when the script starts. The document cannot carry a script
// of its own to do it sooner, because the server's policy blocks one, so a
// person whose choice is not their system's sees the other for a moment.

export const THEME_KEY = 'polyglots-theme'

export const THEMES = ['light', 'dark', 'auto'] as const
export type Theme = (typeof THEMES)[number]

let current: Theme = 'auto'
const listeners = new Set<() => void>()

function show(theme: Theme): void {
  current = theme
  document.documentElement.dataset.theme = theme
  for (const listener of listeners) listener()
}

const themeOf = (word: string | null): Theme => THEMES.find((theme) => theme === word) ?? 'auto'

export function applyStoredTheme(): void {
  show(themeOf(readStored(THEME_KEY)))
}

export function setTheme(theme: Theme): void {
  store(THEME_KEY, theme)
  show(theme)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const stopHearing = onStoredElsewhere(THEME_KEY, (word) => show(themeOf(word)))
  return () => {
    listeners.delete(listener)
    stopHearing()
  }
}

/** The person's choice, not what it comes to: 'auto' stays 'auto'. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, () => current)
}
