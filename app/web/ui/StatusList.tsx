import CircleCheck from 'lucide-react/icons/circle-check'
import CircleDashed from 'lucide-react/icons/circle-dashed'
import Info from 'lucide-react/icons/info'
import OctagonAlert from 'lucide-react/icons/octagon-alert'
import TriangleAlert from 'lucide-react/icons/triangle-alert'
import { useEffect, useRef, type ReactNode } from 'react'
import { Icon } from './Icon.js'
import { announce } from './LiveRegion.js'
import { ProgressBar } from './ProgressBar.js'
import { toneClass, type Tone } from './tone.js'
import './StatusList.css'

export interface StatusItem {
  id: string
  label: string
  /** How it stands, in a few words: "513 terms". */
  state: string
  tone?: Tone
  /** Something is done to it right now: a bar stands in the place of the state, which a reader is told. */
  isWorking?: boolean
  /** How far that is, of max. Left out when it is not known. */
  value?: number | undefined
  max?: number | undefined
  /** Why it is so, when the words above do not say it. */
  detail?: ReactNode
  /** The Button that does something about it. */
  action?: ReactNode
}

export interface StatusListProps {
  /** What the things have in common, for a screen reader. */
  label: string
  items: ReadonlyArray<StatusItem>
}

const ICONS = { neutral: CircleDashed, accent: Info, success: CircleCheck, warn: TriangleAlert, danger: OctagonAlert }

/**
 * Two or three things that are done side by side, and how each stands: a column
 * for each, or a line where there is no room for columns. Small, since it
 * stands beside what the person does meanwhile. For one work that they wait
 * for, use ProgressBar; for things with several values each, Table.
 *
 * A screen reader reads out how a thing has ended, and not how far it is.
 */
export function StatusList({ label, items }: StatusListProps) {
  const known = useRef(new Map<string, string>())
  useEffect(() => {
    for (const { id, label, state, isWorking = false } of items) {
      const before = known.current.get(id)
      if (before !== undefined && before !== state && !isWorking) announce(`${label}: ${state}`)
      known.current.set(id, state)
    }
  })
  // A button that has begun something is gone with the next drawing, and the
  // focus with it. A blur is told of only when the person leaves it.
  const list = useRef<HTMLUListElement>(null)
  const row = useRef<string>(undefined)
  useEffect(() => {
    if (row.current === undefined || document.activeElement !== document.body) return
    const at = items.findIndex(({ id }) => id === row.current)
    row.current = undefined
    ;(list.current!.children[at] as HTMLElement | undefined)?.focus()
  })
  return (
    <ul className="ui-status" aria-label={label} ref={list}>
      {items.map(({ id, label, state, tone = 'neutral', isWorking = false, value, max, detail, action }) => (
        <li key={id} className="ui-status-row" tabIndex={-1} onFocus={() => (row.current = id)} onBlur={() => (row.current = undefined)}>
          <strong className="ui-status-name">{label}</strong>
          <span className={`ui-status-state ${toneClass(tone)}`}>
            {isWorking
              ? <ProgressBar isCompact isWorking {...(value === undefined || max === undefined ? { label: `${label}: ${state}` } : { label, note: state, value, max })} />
              : <><Icon of={ICONS[tone]} />{state}</>}
          </span>
          {detail !== undefined && <span className="ui-status-detail">{detail}</span>}
          {action !== undefined && <span className="ui-status-action">{action}</span>}
        </li>
      ))}
    </ul>
  )
}
