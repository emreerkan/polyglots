import type { ReactNode } from 'react'
import { ProgressBar, type ProgressBarProps } from './ProgressBar.js'
import './WorkList.css'

export interface WorkItemProps {
  /** What it is: a link to it, where there is a place to open. */
  title: ReactNode
  /** Its kind and how it stands, in a few words or a Tag. */
  detail: ReactNode
  /** How far it is. Left out when nobody can say. */
  bar?: ProgressBarProps | undefined
  /** One of several. */
  isCompact?: boolean
}

/**
 * The works that go on by themselves, each as long as it likes, and any number
 * of them. One alone has a bar with its words over it. Several are compact, or
 * eight would push away all that stands below them: two lines for each, or
 * three in a narrow window.
 *
 * Whether it is compact is only a matter of drawing: an item stays the same
 * when the others end, with the focus on its link.
 */
export function WorkList({ label, children }: { label: string; children: ReactNode }) {
  return <ul className="ui-works" aria-label={label}>{children}</ul>
}

export function WorkItem({ title, detail, bar, isCompact = false }: WorkItemProps) {
  const isKnown = bar?.value !== undefined && (bar.max ?? 100) > 0
  return (
    <li className={`ui-work${isCompact ? ' ui-work-compact' : ''}`}>
      <p className="ui-work-head">
        <span>{title}</span>
        {!isCompact && ' · '}
        <span className="ui-work-detail">{detail}</span>
      </p>
      {bar !== undefined && (
        <div className="ui-work-bar">
          <ProgressBar {...bar} isCompact={isCompact} />
          {/* A reader has them from the bar already, except of one whose end is not known: that has no value to say them with. */}
          {isCompact && <span className="ui-work-words" aria-hidden={isKnown}>{[bar.label, bar.note].filter((words) => words !== undefined).join(' · ')}</span>}
        </div>
      )}
    </li>
  )
}
