import type { ReactNode } from 'react'
import { I18nProvider } from 'react-aria-components/I18nProvider'

/** The language the page is written in, which index.html names too. */
const LANGUAGE = 'en-US'

/**
 * Has the page's language for the components. The app has it once, around
 * everything. Without it React Aria takes the browser's: in an Arabic browser
 * the lists of this English page would run from the right, and the words React
 * Aria brings for screen readers would be Arabic.
 */
export function PageLanguage({ children }: { children: ReactNode }) {
  return <I18nProvider locale={LANGUAGE}>{children}</I18nProvider>
}

/** 1359 as "1,359": as the sentences around it are written, whatever the browser speaks. */
export const numberText = (value: number): string => value.toLocaleString(LANGUAGE)

/** A time in milliseconds as "Dec 27, 2026, 2:05 PM", in the computer's own time zone. */
export const timeText = (at: number): string => new Date(at).toLocaleString(LANGUAGE, { dateStyle: 'medium', timeStyle: 'short' })
