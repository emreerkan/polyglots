import { useId, type ReactNode } from 'react'
import './Panel.css'

export interface PanelProps {
  title?: string
  /** A few words at the end of the title's line. */
  note?: string
  /** A link that leads on from all of it, in the same place. What does something with it is a Button in it. */
  action?: ReactNode
  /** What is in it stands one below the other, with a gap between. */
  children: ReactNode
}

/**
 * A sheet that holds what belongs together. Not inside another Panel, and not
 * around a Callout or an EmptyState, which have an edge or air of their own.
 */
export function Panel({ title, note, action, children }: PanelProps) {
  const id = useId()
  return (
    <section className="ui-panel" {...(title === undefined ? {} : { 'aria-labelledby': id })}>
      {title !== undefined && (
        <div className="ui-panel-head">
          <h2 id={id}>{title}</h2>
          {note !== undefined && <span className="ui-panel-note">{note}</span>}
          {action !== undefined && <span className="ui-panel-action">{action}</span>}
        </div>
      )}
      {children}
    </section>
  )
}

/**
 * Things one below the other, with the same gap as in a Panel. A page and a
 * Panel do this for what is directly in them, so it is only for what needs an
 * element around it, as a form does. `isTight` is for the parts of one thing in
 * a list of several: with the same gap inside as between them, nobody sees
 * where one ends.
 */
export function Stack({ children, isTight = false }: { children: ReactNode; isTight?: boolean }) {
  return <div className={`ui-stack${isTight ? ' ui-stack-tight' : ''}`}>{children}</div>
}
