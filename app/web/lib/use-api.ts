import { useCallback, useEffect, useRef, useState } from 'react'
import type { Changed } from '../../src/serve/api-types.js'
import { api, type ApiError } from './api.js'
import { events } from './events.js'

// The first question waits for the event stream, or a change that came between
// the answer and the stream would be told to nobody, and asking twice at every
// start would be the other way out. When no stream comes, the question goes
// out all the same, and its failure is what the screen shows.
const STREAM_PATIENCE_MS = 1000

export interface UseApiOptions {
  /** Asks again when the server says that one of these has changed. */
  on?: ReadonlyArray<Changed>
}

export interface Loaded<T> {
  /** Undefined until the first answer. It stays while the next one is fetched, and when that fails. */
  data: T | undefined
  /** Why the last question failed. Its message can be shown. */
  error: ApiError | undefined
  /** Asks again, as after a change that this page made. */
  reload: () => void
}

/**
 * What the server says at this path, kept up to date. For what a screen shows;
 * what a button does is `api.post`.
 *
 *   const { data, error } = useApi<RunInfo[]>('/api/runs', { on: ['jobs'] })
 *
 * Without a path it asks nothing: for what is known already.
 */
export function useApi<T>(path: string | undefined, { on = [] }: UseApiOptions = {}): Loaded<T> {
  const [state, setState] = useState<{ path: string | undefined; data?: T | undefined; error?: ApiError }>({ path })
  const ask = useRef(() => {})
  // By its words and not as a list, which is a new one at each render.
  const kinds = on.join(' ')

  useEffect(() => {
    if (path === undefined) return
    let asking: AbortController | undefined
    let waiting: ReturnType<typeof setTimeout> | undefined
    ask.current = () => {
      clearTimeout(waiting)
      // The one before is of no use any more, and must not answer last.
      asking?.abort()
      const { signal } = (asking = new AbortController())
      api.get<T>(path, { signal }).then(
        (data) => {
          if (!signal.aborted) setState({ path, data })
        },
        (error: ApiError) => {
          if (!signal.aborted) setState((had) => ({ path, data: had.path === path ? had.data : undefined, error }))
        },
      )
    }
    // One question for several notices at once: a new stream tells of every kind.
    let isQueued = false
    const again = (): void => {
      if (isQueued) return
      isQueued = true
      queueMicrotask(() => {
        isQueued = false
        ask.current()
      })
    }
    // Before the first question, so that no change falls between the two.
    const stops = kinds === '' ? [] : kinds.split(' ').map((kind) => events.onChanged(kind as Changed, again))
    if (stops.length === 0 || events.isListening()) again()
    else waiting = setTimeout(again, STREAM_PATIENCE_MS)
    return () => {
      clearTimeout(waiting)
      stops.forEach((stop) => stop())
      asking?.abort()
      ask.current = () => {}
    }
  }, [path, kinds])

  const reload = useCallback(() => ask.current(), [])
  // An answer to another path is still there until the effect has run.
  const { data, error } = state.path === path ? state : { data: undefined, error: undefined }
  return { data, error, reload }
}
