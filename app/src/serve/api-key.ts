import type { Secrets } from '../types.js'
import { ApiError } from './router.js'

// No key of DeepL or OpenAI is half as long. Without a bound a whole document
// that was on the clipboard would go into the file.
const MAX_LENGTH = 256

/**
 * An API key as it was pasted, checked for being one at all: for every route
 * that takes a key. Throws an ApiError that does not repeat it.
 */
export function pastedKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : ''
  if (key === '') throw new ApiError(400, 'Paste the key first.')
  // Quotes too: the file of the keys cannot hold every mix of them.
  if (key.length > MAX_LENGTH || /[\s\p{Cc}"'`]/u.test(key)) throw new ApiError(400, 'This is not a key as the service gives it. Copy it again, with nothing before or after it.')
  return key
}

// A shorter one would show too large a part of itself. Those of both services
// are longer.
const MIN_HINTED = 20

/**
 * How a key begins and ends, "sk-…a1b2", for a person to tell one from another:
 * all of a key that ever leaves this process, and it goes into the settings'
 * `keys` alone. Undefined for one that it would say too much of.
 *
 * Of a DeepL key only the beginning. The end of one is the mark of the free
 * plan, the same for everybody, or four characters of the secret that nobody
 * needs beside the first three.
 */
export function keyHint(name: keyof Secrets, value: string): string | undefined {
  const key = value.trim()
  // One in the environment has been through no check. What cannot be a key may
  // be anything, and is not quoted.
  if (key.length < MIN_HINTED || !/^[\x21-\x7e]+$/.test(key)) return undefined
  return `${key.slice(0, 3)}…${name === 'DEEPL_API_KEY' ? '' : key.slice(-4)}`
}
