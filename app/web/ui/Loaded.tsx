import type { ReactNode } from 'react'
import { Button } from './Button.js'
import { Callout } from './Callout.js'
import { ProgressBar } from './ProgressBar.js'
import { strings } from './strings.js'
import './Loaded.css'

export interface LoadedProps<T> {
  /** What useApi gave. */
  from: { data: T | undefined; error: { message: string } | undefined; reload: () => void }
  /** What is on its way: "Loading your runs". */
  label: string
  /** Shows the answer. Only here can it be empty, and an `empty` line be true. */
  children: (data: T) => ReactNode
}

/**
 * Stands between useApi and what shows its answer: says that it loads, or what
 * failed with a way to try again. An answer from before stays under the
 * failure. Every screen shows what the server says through it, so that no
 * list says "nothing here" while nobody knows yet.
 */
export function Loaded<T>({ from: { data, error, reload }, label, children }: LoadedProps<T>) {
  return (
    <>
      {error !== undefined && (
        <Callout tone="danger" isAnnounced action={<Button onPress={reload}>{strings.tryAgain}</Button>}>{error.message}</Callout>
      )}
      {data !== undefined ? children(data) : error === undefined && <div className="ui-loading"><ProgressBar label={label} /></div>}
    </>
  )
}
