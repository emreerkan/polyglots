import type { ReactNode } from 'react'
import { Icon, type IconType } from './Icon.js'
import './EmptyState.css'

export interface EmptyStateProps {
  icon?: IconType
  title: string
  /** What to look at first, between the title and the words: Digits. */
  figure?: ReactNode
  /** Why there is nothing, or what comes here. */
  children?: ReactNode
  /** The Button that changes it, if there is one. */
  action?: ReactNode
  /** It is all there is on the page, so its title is the page's main heading and no PageHeader stands above it. */
  isPage?: boolean
}

/**
 * Stands where something will be, and says how it gets there. Not for a list
 * inside a Panel: EntryList and Table have a line of their own, `empty`.
 */
export function EmptyState({ icon, title, figure, children, action, isPage = false }: EmptyStateProps) {
  const Title = isPage ? 'h1' : 'h2'
  return (
    <div className="ui-empty">
      {icon && <Icon of={icon} />}
      <Title>{title}</Title>
      {figure}
      {children !== undefined && <p>{children}</p>}
      {action}
    </div>
  )
}
