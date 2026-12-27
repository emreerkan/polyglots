import { ApiError } from '../../router.js'
import type { RunKind } from './index.js'

// Empty until the "Fetch, and Translate" workstream fills it, as review.ts is
// filled. It is registered in index.ts already, and its request belongs in
// RunRequest in src/serve/api-types.ts.

export const fetch: RunKind = () => {
  throw new ApiError(501, 'Fetch is not in the web interface yet.')
}
