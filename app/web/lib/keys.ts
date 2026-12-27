import { useEffect, useRef, useSyncExternalStore } from 'react'

// Single keys that do something, as in the terminal app. What is on the page
// registers its own, and the list behind `?` is made from what is registered,
// so the list cannot say something that is not so.
//
// `l` (change locale) belongs to the shell and `p` and `x` (pause, stop) to
// the screen of a run. A screen takes neither the letters of the sections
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

// Where letters are typed, or find a row that begins with them. A toast is an
// alertdialog to a screen reader, and nothing that a letter could go wrong in.
const TAKES_KEYS = [
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
  '[role="dialog"], [role="alertdialog"]:not([data-toast])',
  '[role="menu"], [role="listbox"], [role="grid"], [role="tree"]',
].join()

// web/ui/Dialog.tsx has this on what lies over the page. The focus alone does
// not say that a dialog is open: a press on its text takes it away.
const OVER_THE_PAGE = '[data-modal]'

/** The key that was meant, as it is registered. Undefined when it is part of something else. */
function keyOf(event: KeyboardEvent): string | undefined {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.repeat) return undefined
  const { key, code } = event
  // On a keyboard set to Cyrillic, Greek or Arabic letters, the key in the
  // place of the Latin one. code names that place.
  const latin = /^[\x20-\x7e]$/.test(key) ? key : /^Key([A-Z])$/.exec(code)?.[1]
  if (latin === undefined) return undefined
  // A sign is where the keyboard has it, with Shift or without. Shift with a
  // letter is not the letter; a capital without Shift is caps lock.
  if (!/[a-z]/i.test(latin)) return latin
  return event.shiftKey ? undefined : latin.toLowerCase()
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || document.activeElement?.closest(TAKES_KEYS) || document.querySelector(OVER_THE_PAGE)) return
  const key = keyOf(event)
  const binding = key === undefined ? undefined : bindings.find((b) => b.key === key)
  if (!binding) return
  // A letter that opens a screen with a field in it must not land in the field.
  event.preventDefault()
  binding.run()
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
