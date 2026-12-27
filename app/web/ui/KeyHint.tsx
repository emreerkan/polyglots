import './KeyHint.css'

export interface KeyHintProps {
  /** The key, as it is printed on it. */
  k: string
  /** What it does. Without it, the hint belongs to the words beside it. */
  children?: string
}

/**
 * The little key that says a letter does something. It only shows: the letter
 * works because of useKey (web/lib/keys.ts). Not for a button's own key, which
 * the button shows itself when it has a `shortcut`.
 */
export function KeyHint({ k, children }: KeyHintProps) {
  if (children === undefined) return <kbd className="ui-key" aria-hidden="true">{k}</kbd>
  return (
    <span className="ui-key-with-text">
      <kbd className="ui-key">{k}</kbd>
      {children}
    </span>
  )
}
