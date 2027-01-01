import CircleCheck from 'lucide-react/icons/circle-check'
import Info from 'lucide-react/icons/info'
import OctagonAlert from 'lucide-react/icons/octagon-alert'
import TriangleAlert from 'lucide-react/icons/triangle-alert'
import { useEffect, useRef, type ReactNode } from 'react'
import { Icon, type IconType } from './Icon.js'
import { announce } from './LiveRegion.js'
import { toneClass, type Tone } from './tone.js'
import './Callout.css'

export interface CalloutProps {
  tone?: Exclude<Tone, 'neutral'>
  /** In the place of the one of its tone: for two that stand side by side and say different things. */
  icon?: IconType
  title?: string
  /** What it is, and what the person can do now. */
  children: ReactNode
  /** The Button that does it. */
  action?: ReactNode
  /** It has just come, as the answer to something: a screen reader reads it out, by the LiveRegion of the app. Not for one that is there from the start. */
  isAnnounced?: boolean
}

const ICONS = { accent: Info, success: CircleCheck, warn: TriangleAlert, danger: OctagonAlert }

/** What a reader hears: the title and each paragraph apart, where textContent would join their words. */
const wordsOf = (element: HTMLElement): string =>
  [...element.childNodes].map((node) => `${node.textContent}${/^(STRONG|P)$/.test(node.nodeName) ? ' ' : ''}`).join('').replace(/\s+/g, ' ').trim()

/**
 * Something the person must know to go on, where it matters, for as long as it
 * is so. For news that may pass by, use a toast; for the error of one field,
 * the field's `error`.
 */
export function Callout({ tone = 'accent', icon = ICONS[tone], title, children, action, isAnnounced = false }: CalloutProps) {
  const text = useRef<HTMLDivElement>(null)
  const said = useRef('')
  // After every drawing, since the words can change while it is there, and
  // only when they have.
  useEffect(() => {
    const words = isAnnounced ? wordsOf(text.current!) : ''
    if (words !== '' && words !== said.current) announce(words)
    said.current = words
  })
  return (
    <div className={`ui-callout ${toneClass(tone)}`}>
      <Icon of={icon} />
      <div className="ui-callout-text" ref={text}>
        {title !== undefined && <strong>{title}</strong>}
        {children}
      </div>
      {action}
    </div>
  )
}
