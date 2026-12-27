import type { ReactNode } from 'react'
import './StatTile.css'

export interface StatTileProps {
  /** A number is written as the reader writes it; text stays as it is. */
  value: number | string
  /** What is counted, in lower case, read after the number: "need you". */
  label: string
}

/** One number that counts at a glance. For a number inside a sentence, write the sentence. */
export function StatTile({ value, label }: StatTileProps) {
  return (
    <div className="ui-stat">
      <b>{typeof value === 'number' ? value.toLocaleString() : value}</b>
      <small>{label}</small>
    </div>
  )
}

/** StatTiles side by side, two to about six. They wrap on a narrow window. */
export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="ui-stats">{children}</div>
}
