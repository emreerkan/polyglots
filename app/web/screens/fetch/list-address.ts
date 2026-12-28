import type { FetchGet } from '../../../src/serve/api-types.js'
import { withQuery } from '../../lib/api.js'

/** Where a list can be fetched again: the start of the screen, with these projects on it. An id would be worth nothing after the server has started anew. */
export const listAddress = (projects: ReadonlyArray<string>, get?: FetchGet): string => withQuery('/fetch', { project: projects.join('\n'), get })
