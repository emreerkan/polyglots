import LoaderCircle from 'lucide-react/icons/loader-circle'
import type { ComponentProps, ReactNode } from 'react'
import { Button as AriaButton } from 'react-aria-components/Button'
import { useKey } from '../lib/keys.js'
import { linkOf, NewTabHint } from './ExternalLink.js'
import { Icon, type IconType } from './Icon.js'
import { KeyHint } from './KeyHint.js'
import { strings } from './strings.js'
import './Button.css'

interface CommonProps {
  /** What it does, a verb first. Text only, because it is also the button's name in the list of keys. */
  children: string
  /**
   * primary: the one thing this screen is for, once in a screen at most.
   * danger: something is lost by it; belongs into a Dialog that asks first.
   * quiet: beside others that matter more, and for icons.
   */
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger'
  icon?: IconType
  /** Shows the icon alone. The words stay for a screen reader. */
  isIconOnly?: boolean
}

export type ButtonProps = CommonProps &
  (
    | {
        onPress: () => void
        /** A letter that does the same. It is shown on the button, works, and is in the list behind `?`. Not inside a Dialog, where no letter works. */
        shortcut?: string
        isDisabled?: boolean
        /** It was pressed and is not done: it keeps its place and the focus, and does nothing. */
        isPending?: boolean
        isSubmit?: never
        href?: never
      }
    | {
        /** Sends the Form it stands in, as Enter in a field does. What happens then is the Form's `onSubmit`. */
        isSubmit: true
        isDisabled?: boolean
        isPending?: boolean
        onPress?: never
        shortcut?: never
        href?: never
      }
    | {
        /** Where it leads. It is a link then, which can be opened in another tab. An address of another site opens in one by itself, and says so. What is no http or https address is shown as the words alone. */
        href: string
        onPress?: never
        isSubmit?: never
        shortcut?: never
        isDisabled?: never
        isPending?: never
      }
  )

/**
 * Does something when it is pressed, or leads to another screen with `href`.
 * Inside a sentence use a plain `<a href>`, which is styled and routed as it is.
 */
export function Button({ children, variant = 'secondary', icon, isIconOnly = false, isSubmit, href, onPress, shortcut, isDisabled = false, isPending = false }: ButtonProps) {
  useKey(shortcut ?? '', () => onPress?.(), { label: children, isDisabled: shortcut === undefined || isDisabled || isPending })
  const className = `ui-button ui-button-${variant}${isIconOnly ? ' ui-button-icon' : ''}`
  const label = isIconOnly ? { 'aria-label': children, title: children } : {}
  const inside = (
    <>
      {isPending ? <Icon of={LoaderCircle} /> : icon && <Icon of={icon} />}
      {!isIconOnly && children}
      {!isIconOnly && shortcut !== undefined && <KeyHint k={shortcut} />}
    </>
  )
  // A plain link: the browser does everything a link can do, and the router
  // listens for it.
  if (href !== undefined) {
    const link = linkOf(href)
    if (link === undefined) return <span>{children}</span>
    if (link.target === undefined) return <a className={className} {...link} {...label}>{inside}</a>
    const name = `${children} (${strings.newTab})`
    return <a className={className} {...link} {...(isIconOnly ? { 'aria-label': name, title: name } : {})}>{inside}{!isIconOnly && <NewTabHint />}</a>
  }
  return (
    <AriaButton
      className={className}
      type={isSubmit === true ? 'submit' : 'button'}
      // For Form, since a pending button has another type.
      {...(isSubmit === true ? { 'data-submit': true } : {})}
      onPress={() => onPress?.()}
      isDisabled={isDisabled}
      isPending={isPending}
      // React Aria has no prop for a title, only this way to the element.
      {...(isIconOnly ? { 'aria-label': children, render: (props: ComponentProps<'button'>) => <button {...props} title={children} /> } : {})}
    >
      {inside}
    </AriaButton>
  )
}

/** Buttons side by side, the first the most important. They wrap on a narrow window. */
export function Actions({ children }: { children: ReactNode }) {
  return <div className="ui-actions">{children}</div>
}
