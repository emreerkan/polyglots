import type { ReactNode } from 'react'
import { ProgressBar as AriaProgressBar } from 'react-aria-components/ProgressBar'
import { Label } from 'react-aria-components/Label'
import { strings } from './strings.js'
import './ProgressBar.css'

export interface ProgressBarProps {
  /** Where it is, in words: "Batch 5 of 14". */
  label: string
  /** How long that has gone on, beside the label: "1:40". It can be another each second, which the label cannot, since a screen reader has that as the bar's name. */
  time?: ReactNode
  /** What else is known of it: "about 6 minutes left". */
  note?: string
  value?: number | undefined
  /** Without a value, or while this is 0, the end is not known and the bar moves to and fro. */
  max?: number
  /** It stands still because the person said so. */
  isPaused?: boolean
  /** Something is done right now, though the value can stay for minutes: a light goes over the bar. */
  isWorking?: boolean
  /** The bar alone, as high as a line of text, where its name stands beside it already: a reader is told label and note, and the percentage is drawn after it. */
  isCompact?: boolean
}

// An empty bar reads as one that has not begun, and one that is here has. Only
// what is drawn: the value that a screen reader is told stays as it is.
const BEGUN = 3

/** How far something with an end is. For a number without an end, use StatTile. */
export function ProgressBar({ label, time, note, value, max = 100, isPaused = false, isWorking = false, isCompact = false }: ProgressBarProps) {
  const isUnknown = value === undefined || max <= 0
  // One without a known end moves by itself.
  const isLit = isWorking && !isPaused && !isUnknown
  const classes = ['ui-progress', ...(isPaused ? ['ui-progress-paused'] : []), ...(isCompact ? ['ui-progress-compact'] : [])].join(' ')
  const valueLabel = note === undefined ? undefined : isCompact ? note : `${label}, ${note}`
  // Words in the place of the percentage only when they say more than it does:
  // the label alone is the bar's name, and would be read out twice.
  return (
    <AriaProgressBar className={classes} {...(isCompact ? { 'aria-label': label } : {})} {...(isUnknown ? { isIndeterminate: true } : { value, maxValue: max, ...(valueLabel === undefined ? {} : { valueLabel }) })}>
      {({ percentage: reached = 0 }) => {
        const percentage = Math.max(BEGUN, reached)
        return <>
          {!isCompact && (
            <div className="ui-progress-head">
              <span className="ui-progress-now"><Label>{label}</Label>{time !== undefined && <span className="ui-progress-time"> · {time}</span>}</span>
              {(note !== undefined || isLit) && <span className="ui-progress-note">{note} {isLit && <span className="ui-progress-mark">{strings.working}</span>}</span>}
            </div>
          )}
          <div className={`ui-progress-track${isLit ? ' ui-progress-working' : ''}`}>
            {isUnknown ? <div className="ui-progress-fill ui-progress-fill-unknown" /> : <div className="ui-progress-fill" style={{ inlineSize: `${percentage}%` }} />}
          </div>
          {/* Down, since nothing is at its end before it is. */}
          {isCompact && !isUnknown && <span className="ui-progress-note" aria-hidden="true">{Math.floor(reached)}%</span>}
        </>
      }}
    </AriaProgressBar>
  )
}
