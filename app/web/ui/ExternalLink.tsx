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
 * What an address of another site needs on its link: opened in place, it would
 * take the place of polyglots, whose window has no way back. Nothing for a
 * place in the page. noreferrer, since the other site need not know where the
 * person came from.
 */
export function leaving(href: string): { target?: '_blank'; rel?: string } {
  const { protocol, origin } = new URL(href, location.href)
  return protocol.startsWith('http') && origin !== location.origin ? { target: '_blank', rel: 'noopener noreferrer' } : {}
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
 * that `href` does the same. To a place in polyglots, a plain `<a href>`.
 */
export function ExternalLink({ href, children }: ExternalLinkProps) {
  return <a className="ui-external" href={href} {...leaving(href)}>{children}<NewTabHint /></a>
}
