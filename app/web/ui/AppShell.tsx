import Menu from 'lucide-react/icons/menu'
import X from 'lucide-react/icons/x'
import { useId, useRef, useState, type ComponentProps, type ReactNode, type Ref } from 'react'
import { Button as AriaButton } from 'react-aria-components/Button'
import { Icon, type IconType } from './Icon.js'
import { KeyHint } from './KeyHint.js'
import { strings } from './strings.js'
import './AppShell.css'
import './Button.css'

export interface AppShellProps {
  /** The NavItems. */
  nav: ReactNode
  /** At the end of the sidebar. */
  footer?: ReactNode
  /** What the whole page has to say: above the screen, whichever it is. */
  notice?: ReactNode
  /** The screen. What it gives stands one below the other, with a gap between. */
  children: ReactNode
  /** Under the screen: the keys worth knowing. */
  foot?: ReactNode
  /** Where the page is. The sidebar of a narrow window closes when it changes, by a letter too. */
  place: string
  mainRef?: Ref<HTMLElement>
}

/**
 * The frame of the application: the sidebar and the page beside it. On a
 * narrow window the sidebar is a bar with a button that opens it. The app has
 * it once; a screen never uses it.
 */
export function AppShell({ nav, footer, notice, children, foot, place, mainRef }: AppShellProps) {
  // The place it was opened at, so that it is closed at any other.
  const [openAt, setOpenAt] = useState<string>()
  const isOpen = openAt === place
  // Not only closed there but forgotten, or it would be open again when the
  // person comes back.
  if (openAt !== undefined && !isOpen) setOpenAt(undefined)
  const menu = useRef<HTMLButtonElement>(null)
  const id = useId()
  return (
    <div className="ui-shell">
      <a className="ui-skip" href={`#${id}-main`}>{strings.skip}</a>
      <aside
        className={`ui-side${isOpen ? ' ui-side-open' : ''}`}
        onKeyDownCapture={(event) => {
          if (event.key !== 'Escape' || !isOpen) return
          setOpenAt(undefined)
          // What had the focus is about to be hidden.
          menu.current?.focus()
        }}
      >
        <div className="ui-brand">
          <a className="ui-brand-name" href="/">
            <span className="ui-brand-mark" aria-hidden="true">pg</span>
            polyglots
          </a>
          <div className="ui-shell-menu">
            <AriaButton
              ref={menu}
              className="ui-button ui-button-quiet ui-button-icon"
              aria-label={strings.sections}
              aria-expanded={isOpen}
              aria-controls={`${id}-side`}
              onPress={() => setOpenAt(isOpen ? undefined : place)}
              // As in Button.tsx: React Aria has no prop for a title.
              render={(props: ComponentProps<'button'>) => <button {...props} title={strings.sections} />}
            >
              <Icon of={isOpen ? X : Menu} />
            </AriaButton>
          </div>
        </div>
        <div
          className="ui-side-body"
          id={`${id}-side`}
          onClick={(event) => {
            // Also one that leads to where the page is already.
            if ((event.target as Element).closest('a')) setOpenAt(undefined)
          }}
        >
          <nav className="ui-side-nav" aria-label={strings.sections}>{nav}</nav>
          <div className="ui-side-foot">{footer}</div>
        </div>
      </aside>
      <main className="ui-main" id={`${id}-main`} tabIndex={-1} ref={mainRef}>
        <div className="ui-notices">{notice}</div>
        <div className="ui-page">{children}</div>
        {foot !== undefined && <div className="ui-main-foot">{foot}</div>}
      </main>
    </div>
  )
}

export interface NavItemProps {
  href: string
  icon: IconType
  children: string
  /** The letter that goes there. It is only shown: the app registers it. */
  shortcut?: string
  isCurrent?: boolean
}

/** One section in the sidebar. A way to another screen from inside a page is a Button with `href`. */
export function NavItem({ href, icon, children, shortcut, isCurrent = false }: NavItemProps) {
  return (
    <a className="ui-nav" href={href} {...(isCurrent ? { 'aria-current': 'page' as const } : {})}>
      <Icon of={icon} />
      {children}
      {shortcut !== undefined && <KeyHint k={shortcut} />}
    </a>
  )
}

export interface SideLinkProps {
  href: string
  title: string
  detail?: string | undefined
}

/** A fact at the end of the sidebar that leads to where it is changed: the locale. */
export function SideLink({ href, title, detail }: SideLinkProps) {
  return (
    <a className="ui-side-link" href={href}>
      <b>{title}</b>
      {detail !== undefined && <span>{detail}</span>}
    </a>
  )
}

/** The window without the frame, for the time before there is an application to show. */
export function BarePage({ children }: { children: ReactNode }) {
  return <main className="ui-bare">{children}</main>
}
