import { useCallback, useEffect, useRef, useState } from 'react'
import type { Changed } from '../../src/serve/api-types.js'
import { api, type ApiError } from './api.js'
import { events } from './events.js'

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
 */
export function useApi<T>(path: string, { on = [] }: UseApiOptions = {}): Loaded<T> {
  const [state, setState] = useState<{ path: string; data?: T | undefined; error?: ApiError }>({ path })
  const ask = useRef(() => {})
  // By its words and not as a list, which is a new one at each render.
  const kinds = on.join(' ')

  useEffect(() => {
    let asking: AbortController | undefined
    ask.current = () => {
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
    const again = (): void => ask.current()
    // Before the first question, so that no change falls between the two.
    const stops = kinds === '' ? [] : kinds.split(' ').map((kind) => events.onChanged(kind as Changed, again))
    again()
    return () => {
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
