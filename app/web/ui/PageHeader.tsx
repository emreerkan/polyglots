import type { ReactNode } from 'react'
import { useThingTitle } from '../lib/page-title.js'
import { Actions } from './Button.js'
import './PageHeader.css'

export interface PageHeaderProps {
  /** What the page is about: a file, a project, a task. It keeps its own direction, as a name can come from a file. */
  title: string
  /** The section it belongs to, when the title does not say it. The title is in the title of the window then, before the section. */
  section?: string
  /** One line of facts, with a file name in `<code>`. */
  children?: ReactNode
  /** What can be done with all of it: Buttons, which stand side by side by themselves. */
  actions?: ReactNode
}

/** The first thing on every screen, once. It has the page's one main heading. */
export function PageHeader({ title, section, children, actions }: PageHeaderProps) {
  useThingTitle(section === undefined ? undefined : title)
  return (
    <header className="ui-page-header">
      <div>
        {section !== undefined && <p className="ui-page-section">{section}</p>}
        <h1><bdi dir="auto">{title}</bdi></h1>
        {children !== undefined && <p className="ui-page-detail">{children}</p>}
      </div>
      {actions !== undefined && <Actions>{actions}</Actions>}
    </header>
  )
}
