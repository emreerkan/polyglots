import { useEffect, useState } from 'react'
import { searchKey, type ProjectResults } from '../../commands/project-search.js'
import { useCommands } from '../commands.js'

// Long enough that typing a word asks once, short enough not to be noticed.
const PAUSE_MS = 300

export interface SearchView {
  /** What the typed text finds. Undefined while it is asked, and for text that is not a search. */
  results?: ProjectResults
  searching: boolean
}

/**
 * Searches for the typed text once typing pauses, and drops a search the text
 * has moved on from. An answer the app already has is read during the render,
 * so going back to an earlier text shows its results with no frame between.
 */
export function useProjectSearch(text: string): SearchView {
  const { projectSearch } = useCommands()
  const key = searchKey(text)
  const [answer, setAnswer] = useState<{ key: string; results: ProjectResults } | undefined>(undefined)
  const kept = key === undefined ? undefined : projectSearch.kept(key)
  const known = kept !== undefined

  useEffect(() => {
    if (key === undefined || known) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      projectSearch.search(key, controller.signal).then(
        (results) => !controller.signal.aborted && setAnswer({ key, results }),
        // Only a cancelled search rejects, and nobody is waiting for that one.
        () => undefined,
      )
    }, PAUSE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
    // Not on `known`: the search's own answer makes it true, and that must not
    // cancel the search that is delivering it.
  }, [key, projectSearch])

  if (key === undefined) return { searching: false }
  const results = kept ?? (answer?.key === key ? answer.results : undefined)
  return results ? { results, searching: false } : { searching: true }
}
