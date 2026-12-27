import { ApiError } from '../../router.js'
import type { RunKind } from './index.js'

// Owner: Fetch, and Translate.
// Turns the request into a run, as review.ts does. It is registered in index.ts
// already, and its request belongs in RunRequest in src/serve/api-types.ts.
// The 501 is held by test/serve/api/runs.test.ts, until this is filled.

export const translate: RunKind = () => {
  throw new ApiError(501, 'Translate is not in the web interface yet.')
}
