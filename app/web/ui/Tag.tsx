import { toneClass, type Tone } from './tone.js'
import './Tag.css'

export interface TagProps {
  tone?: Tone
  /** One or two words. */
  children: string
}

/** The state of one thing among others: a string, a run, a key. It cannot be pressed; that is a Button. */
export function Tag({ tone = 'neutral', children }: TagProps) {
  return <span className={`ui-tag ${toneClass(tone)}`}>{children}</span>
}
