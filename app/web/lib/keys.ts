import { useEffect, useRef, useSyncExternalStore } from 'react'
import { keyOf } from './key-of.js'

// Single keys that do something, as in the terminal app. What is on the page
// registers its own, and the list behind `?` is made from what is registered,
// so the list cannot say something that is not so.
//
// `?` (all keys) and `l` (change locale) belong to the shell (web/app/App.tsx),
// and `p` and `x` (pause, stop) to the screen of a run. A screen takes neither the letters of the sections
// (web/app/nav.ts) nor these for anything else.

export interface KeyOptions {
  /** What the key does, for the list. */
  label: string
  /** The heading it stands under in the list. */
  group?: string
  /** Neither works nor is listed. */
  isDisabled?: boolean
}

export interface RegisteredKey {
  key: string
  label: string
  group: string | undefined
}

interface Binding extends RegisteredKey {
  run: () => void
}

let bindings: Binding[] = []
// Kept beside the bindings, since useSyncExternalStore needs the same object
// until something changes.
let listed: RegisteredKey[] = []
const listeners = new Set<() => void>()

function change(next: Binding[]): void {
  if (next.length > 0 && bindings.length === 0) document.addEventListener('keydown', onKeyDown)
  if (next.length === 0) document.removeEventListener('keydown', onKeyDown)
  bindings = next
  listed = bindings.map(({ key, label, group }) => ({ key, label, group }))
  for (const listener of listeners) listener()
}

function register(binding: Binding): () => void {
  const taken = bindings.find((b) => b.key === binding.key)
  // Thrown, because one of the two would never run, and only its author can
  // say which was meant.
  if (taken) throw new Error(`The key "${binding.key}" is taken by "${taken.label}", so "${binding.label}" cannot have it.`)
  change([...bindings, binding])
  return () => change(bindings.filter((b) => b !== binding))
}

// web/ui/Dialog.tsx has this on what lies over the page. The focus alone does
// not say that a dialog is open: a press on its text takes it away.
export const OVER_THE_PAGE = '[data-modal]'

/** Does what the key is for, and says whether it is for anything now. Pressed in a frame of the page, it comes here from web/ui/Embedded.tsx. */
export function pressKey(key: string): boolean {
  if (document.querySelector(OVER_THE_PAGE)) return false
  const binding = bindings.find((b) => b.key === key)
  binding?.run()
  return binding !== undefined
}

function onKeyDown(event: KeyboardEvent): void {
  const key = keyOf(event)
  // A letter that opens a screen with a field in it must not land in the field.
  if (key !== undefined && pressKey(key)) event.preventDefault()
}

/**
 * Calls the handler when the key is pressed, while the component is on the
 * page. A button takes its key as `shortcut` instead, which also shows it.
 *
 *   useKey('n', addTerm, { label: 'Add a term' })
 */
export function useKey(key: string, handler: () => void, { label, group, isDisabled = false }: KeyOptions): void {
  const latest = useRef(handler)
  useEffect(() => {
    latest.current = handler
  })
  useEffect(() => {
    if (isDisabled) return
    return register({ key, label, group, run: () => latest.current() })
  }, [key, label, group, isDisabled])
}

export const registeredKeys = (): RegisteredKey[] => listed

/** The keys that work now, for the list of them. */
export function useRegisteredKeys(): RegisteredKey[] {
  return useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, registeredKeys)
}
