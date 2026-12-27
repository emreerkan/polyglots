import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from './api.js'
import { strings } from './strings.js'

export interface Action<A extends unknown[]> {
  /**
   * Does the work. True when it was done, false when it was not and `problem`
   * says why. It never rejects. Pressed again before the end it does nothing,
   * and answers for the work that goes on.
   */
  run: (...args: A) => Promise<boolean>
  /** For the button's `isPending`. */
  isPending: boolean
  /** Why the last try failed, until the next one. It can be shown. */
  problem: string | undefined
}

/**
 * What to show of something that was thrown. Only an ApiError has words for
 * the person. Anything else is a mistake in the page's own code: shown as it
 * is, "undefined is not a function" would pass for an answer of the server.
 */
export function problemOf(error: unknown): string {
  if (error instanceof ApiError) return error.message
  console.error(error)
  return strings.mistake
}

/** Whether the component is still on the page, asked when an answer is here. */
export function useIsHere(): () => boolean {
  const isHere = useRef(false)
  useEffect(() => {
    isHere.current = true
    return () => void (isHere.current = false)
  }, [])
  return useCallback(() => isHere.current, [])
}

/**
 * A button that changes something on the server. What a screen shows is
 * useApi's.
 *
 *   const save = useAction(async () => {
 *     await api.put('/api/settings', { batchSize })
 *     toast('Saved.', { tone: 'success' })
 *   })
 *   <Button isPending={save.isPending} onPress={() => void save.run()}>Save</Button>
 *   {save.problem !== undefined && <Callout tone="danger" isAnnounced>{save.problem}</Callout>}
 *
 * One for each button. Two that share one would free each other.
 */
export function useAction<A extends unknown[]>(work: (...args: A) => unknown): Action<A> {
  const [isPending, setPending] = useState(false)
  const [problem, setProblem] = useState<string>()
  const isHere = useIsHere()
  // A ref beside the state, which is only there with the next drawing: two
  // presses before it would do the work twice, and some of it is paid for.
  const going = useRef<Promise<boolean>>(undefined)
  const latest = useRef(work)
  useEffect(() => {
    latest.current = work
  })

  const run = useCallback(
    (...args: A): Promise<boolean> => {
      const end = (why: string | undefined): boolean => {
        going.current = undefined
        if (isHere()) {
          setPending(false)
          setProblem(why)
        }
        return why === undefined
      }
      if (going.current) return going.current
      setPending(true)
      setProblem(undefined)
      return (going.current = (async () => latest.current(...args))().then(
        () => end(undefined),
        (error: unknown) => end(problemOf(error)),
      ))
    },
    [isHere],
  )
  return { run, isPending, problem }
}
