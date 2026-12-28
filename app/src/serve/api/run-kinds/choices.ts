import { ApiError } from '../../router.js'

// What the kinds of run check a request with.

/** A choice that is on or off, or was left out. */
export function choice(body: Record<string, unknown>, name: string, unsaid = false): boolean {
  const value = body[name] ?? unsaid
  if (typeof value !== 'boolean') throw new ApiError(400, `${name} must be true or false.`)
  return value
}
