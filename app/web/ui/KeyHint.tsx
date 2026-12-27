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

export interface KeyListProps {
  groups: ReadonlyArray<{ title: string; keys: ReadonlyArray<{ key: string; label: string }> }>
}

/** Keys with what each does, under headings. The app shows the ones that work now behind `?`; a screen does not list its own. */
export function KeyList({ groups }: KeyListProps) {
  return (
    <div className="ui-key-list">
      {groups.map(({ title, keys }) => (
        <section key={title}>
          <h3>{title}</h3>
          <ul>
            {keys.map(({ key, label }) => (
              <li key={key}><KeyHint k={key}>{label}</KeyHint></li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
