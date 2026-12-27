// Which key was meant, and whether it is anybody's but the page's. Apart from
// keys.ts, which needs React: a document in a frame has none, perhaps, and
// hands its keys to the page by the same rules (web/lib/embed.ts).

// Where letters are typed, or find a row that begins with them. A toast is an
// alertdialog to a screen reader, and nothing that a letter could go wrong in.
const TAKES_KEYS = [
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
  '[role="dialog"], [role="alertdialog"]:not([data-toast])',
  '[role="menu"], [role="listbox"], [role="grid"], [role="tree"]',
].join()

/** The key, as it is registered. Undefined when it is part of something else, or when what has the focus takes letters. */
export function keyOf(event: KeyboardEvent): string | undefined {
  if (event.defaultPrevented || document.activeElement?.closest(TAKES_KEYS)) return undefined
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
