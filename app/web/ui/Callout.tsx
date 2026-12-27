import CircleCheck from 'lucide-react/icons/circle-check'
import Info from 'lucide-react/icons/info'
import OctagonAlert from 'lucide-react/icons/octagon-alert'
import TriangleAlert from 'lucide-react/icons/triangle-alert'
import type { ReactNode } from 'react'
import { Icon } from './Icon.js'
import { toneClass, type Tone } from './tone.js'
import './Callout.css'

export interface CalloutProps {
  tone?: Exclude<Tone, 'neutral'>
  title?: string
  /** What it is, and what the person can do now. */
  children: ReactNode
  /** The Button that does it. */
  action?: ReactNode
  /** It has just come, as the answer to something: a screen reader says it at once. Not for one that is there from the start. */
  isAnnounced?: boolean
}

const ICONS = { accent: Info, success: CircleCheck, warn: TriangleAlert, danger: OctagonAlert }

/**
 * Something the person must know to go on, where it matters, for as long as it
 * is so. For news that may pass by, use a toast; for the error of one field,
 * the field's `error`.
 */
export function Callout({ tone = 'accent', title, children, action, isAnnounced = false }: CalloutProps) {
  const role = tone === 'danger' || tone === 'warn' ? 'alert' : 'status'
  return (
    <div className={`ui-callout ${toneClass(tone)}`} {...(isAnnounced ? { role } : {})}>
      <Icon of={ICONS[tone]} />
      <div className="ui-callout-text">
        {title !== undefined && <strong>{title}</strong>}
        {children}
      </div>
      {action}
    </div>
  )
}
