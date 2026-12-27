import { useCallback, useEffect, useRef, useState } from 'react'
import type { JobEvent, JobInfo, RunDetail } from '../../src/serve/api-types.js'
import { api, type ApiError } from './api.js'
import { events } from './events.js'
import type { Loaded } from './use-api.js'

/** A run, and everything it has said so far. */
export interface JobSoFar {
  job: JobInfo
  events: ReadonlyArray<JobEvent>
}

/**
 * A run by its id, kept up to date while it goes. For the screen of a run;
 * what the events come to is the reducers' to say, in src/progress.
 *
 *   const run = useJob(id)
 *   <Loaded from={run} label="Loading the review">{({ job, events }) => …}</Loaded>
 *
 * The events of before come first, page by page, and only the whole of them
 * is given on: the stream alone would bring them too, but would not say when
 * they are all there, and the numbers of a long run would count up from zero
 * each time its window is opened.
 */
export function useJob(id: string): Loaded<JobSoFar> {
  const [state, setState] = useState<{ id: string; data?: JobSoFar | undefined; error?: ApiError | undefined }>({ id })
  const ask = useRef(() => {})

  useEffect(() => {
    const leaving = new AbortController()
    const { signal } = leaving
    const path = `/api/runs/${encodeURIComponent(id)}`
    let data: JobSoFar | undefined
    let stopWatching: (() => void) | undefined
    let isAsking = false
    let isAskedAgain = false

    const last = (known: ReadonlyArray<JobEvent>): number | undefined => known.at(-1)?.seq
    /** With those that are new. The stream and an answer can both bring the same one. */
    const joined = (known: ReadonlyArray<JobEvent>, more: ReadonlyArray<JobEvent>): ReadonlyArray<JobEvent> => {
      const fresh = more.filter((e) => e.seq > (last(known) ?? -1))
      return fresh.length === 0 ? known : [...known, ...fresh]
    }
    const show = (next: JobSoFar): void => {
      if (signal.aborted) return
      data = next
      setState({ id, data })
    }
    const fail = (error: ApiError): void => {
      if (!signal.aborted) setState({ id, data, error })
    }

    async function load(): Promise<void> {
      let known: ReadonlyArray<JobEvent> = data?.events ?? []
      for (;;) {
        const { job, events: page, more } = await api.get<RunDetail>(path, { query: { after: last(known) }, signal })
        known = joined(known, page)
        // With what the stream has brought meanwhile.
        if (!more) return show({ job, events: joined(known, data?.events ?? []) })
      }
    }

    // One question at a time. Two at once could answer in the wrong order, and
    // the older state of the run would stay.
    async function question(): Promise<void> {
      isAskedAgain = true
      if (isAsking) return
      isAsking = true
      while (isAskedAgain && !signal.aborted) {
        isAskedAgain = false
        await load().catch(fail)
      }
      isAsking = false
      if (data && data.job.endedAt === undefined && !stopWatching) watch(data)
    }

    function watch({ events: known }: JobSoFar): void {
      if (signal.aborted) return
      const after = last(known)
      stopWatching = events.watchJob(id, (event) => show({ ...data!, events: joined(data!.events, [event]) }), {
        ...(after === undefined ? {} : { after }),
        onRefused: fail,
      })
    }

    ask.current = () => void question()
    // Its state is not among the events: a run that was killed says nothing.
    // Heard before the first question, so that no change falls between.
    const stopHearing = events.onChanged('jobs', () => ask.current())
    ask.current()
    return () => {
      leaving.abort()
      stopHearing()
      stopWatching?.()
      ask.current = () => {}
    }
  }, [id])

  const reload = useCallback(() => ask.current(), [])
  // The run of before is still there until the effect has run.
  const { data, error } = state.id === id ? state : { data: undefined, error: undefined }
  return { data, error, reload }
}
