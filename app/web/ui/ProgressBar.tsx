import { ProgressBar as AriaProgressBar } from 'react-aria-components/ProgressBar'
import { Label } from 'react-aria-components/Label'
import './ProgressBar.css'

export interface ProgressBarProps {
  /** Where it is, in words: "Batch 5 of 14". */
  label: string
  /** What else is known of it: "about 6 minutes left". */
  note?: string
  value?: number | undefined
  /** Without a value, or while this is 0, the end is not known and the bar moves to and fro. */
  max?: number
  /** It stands still because the person said so. */
  isPaused?: boolean
}

/** How far something with an end is. For a number without an end, use StatTile. */
export function ProgressBar({ label, note, value, max = 100, isPaused = false }: ProgressBarProps) {
  const isUnknown = value === undefined || max <= 0
  return (
    <AriaProgressBar className={`ui-progress${isPaused ? ' ui-progress-paused' : ''}`} {...(isUnknown ? { isIndeterminate: true } : { value, maxValue: max })}>
      {({ percentage }) => (
        <>
          <div className="ui-progress-head">
            <Label>{label}</Label>
            {note !== undefined && <span className="ui-progress-note">{note}</span>}
          </div>
          <div className="ui-progress-track">
            {isUnknown ? <div className="ui-progress-fill ui-progress-fill-unknown" /> : <div className="ui-progress-fill" style={{ inlineSize: `${percentage}%` }} />}
          </div>
        </>
      )}
    </AriaProgressBar>
  )
}
