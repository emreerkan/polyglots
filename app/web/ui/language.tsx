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

const counted = (n: number, one: string, many: string): string => `${numberText(n)} ${n === 1 ? one : many}`

/** How long something has gone on, to be watched: "1:40", "1:02:09". */
export function clockText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const two = (n: number): string => String(n).padStart(2, '0')
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]
  return `${hours > 0 ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`
}

/** How long something takes, as it is guessed: "about 6 minutes", "about 1 hour and 5 minutes". */
export function aboutText(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return 'less than a minute'
  if (minutes < 60) return `about ${counted(minutes, 'minute', 'minutes')}`
  const rest = minutes % 60
  return `about ${counted(Math.floor(minutes / 60), 'hour', 'hours')}${rest === 0 ? '' : ` and ${counted(rest, 'minute', 'minutes')}`}`
}
