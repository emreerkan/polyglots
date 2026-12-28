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
