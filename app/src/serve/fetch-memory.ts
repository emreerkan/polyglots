import type { runTmFetch, TmFetchProgress, TmFetchResult } from '../commands/tm-fetch.js'
import { askOwnProcess } from './own-process.js'

export type FetchAnswer = { result: TmFetchResult } | { message: string; code?: string }

/**
 * runTmFetch in a process of its own. A published memory is parsed in one go:
 * 15 MB keep the thread for 0.9 seconds and 77 MB for 3.5, with 1.2 GB of
 * memory, and the choice of a locale begins it without anybody asking for it.
 *
 * The plan is what the server has checked. The client is not used: the other
 * process has the real one, and a function cannot be handed over.
 */
export const fetchMemoryApart: typeof runTmFetch = async (plan, _client, { onProgress, signal } = {}) => {
  const answer = await askOwnProcess<FetchAnswer>('fetch-memory-child', [], signal ?? new AbortController().signal, {
    // Not as an argument: a locale with thousands of projects has a longer
    // plan than Windows takes on a command line.
    input: JSON.stringify(plan),
    onProgress: (now) => void onProgress?.(now as TmFetchProgress),
  })
  if ('result' in answer) return answer.result
  throw Object.assign(new Error(answer.message), answer.code === undefined ? {} : { code: answer.code })
}
