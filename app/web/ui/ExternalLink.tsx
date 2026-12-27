import SquareArrowOutUpRight from 'lucide-react/icons/square-arrow-out-up-right'
import type { ReactNode } from 'react'
import { Icon } from './Icon.js'
import { strings } from './strings.js'
import './ExternalLink.css'

export interface ExternalLinkProps {
  /** An address of another site. */
  href: string
  children: ReactNode
}

/**
 * What an address needs on its link. One of another site opens in a new tab: in
 * place it would take the place of polyglots, whose window has no way back.
 * noreferrer, since the other site need not know where the person came from.
 * Nothing for a place in the page.
 *
 * Undefined for what is no address of the web, or none at all, and then there
 * is no link: an address can come from a file or a server, a `data:` or
 * `vscode:` one starts something nobody meant, and one that cannot be read
 * must not take the screen with it.
 */
export function linkOf(href: string): { href: string; target?: '_blank'; rel?: string } | undefined {
  let to: URL
  try {
    to = new URL(href, location.href)
  } catch {
    return undefined
  }
  if (to.protocol !== 'http:' && to.protocol !== 'https:') return undefined
  return to.origin === location.origin ? { href } : { href, target: '_blank', rel: 'noopener noreferrer' }
}

/** The sign beside the words of such a link. */
export function NewTabHint() {
  return (
    <>
      <Icon of={SquareArrowOutUpRight} />
      <span className="ui-hidden"> ({strings.newTab})</span>
    </>
  )
}

/**
 * A link inside a sentence to another site: translate.wordpress.org, a page of
 * the documents. It opens in a new tab and says so. As a button, a Button with
 * that `href` does the same. What is no http or https address is shown as its
 * words alone. To a place in polyglots, a plain `<a href>`.
 */
export function ExternalLink({ href, children }: ExternalLinkProps) {
  const link = linkOf(href)
  if (link === undefined) return children
  return <a className="ui-external" {...link}>{children}<NewTabHint /></a>
}
