import { useEffect, useRef, useState } from 'react'
import type { JobInfo, RunRequest } from '../../src/serve/api-types.js'
import { useRouter } from '../app/router.js'
import { api, type ApiError } from '../lib/api.js'

export interface StartRun {
  /** Starts the run and opens it. False when the server refused it: `problem` says why. */
  start: (request: RunRequest) => Promise<boolean>
  isStarting: boolean
  /** Why the last try did not start one. It can be shown. */
  problem: string | undefined
}

/**
 * The button that starts a run. The run then opens at /<its kind>/<its id>,
 * unless the person has gone elsewhere meanwhile: it is started all the same,
 * and is in the list of runs.
 */
export function useStartRun(): StartRun {
  const { navigate } = useRouter()
  const [isStarting, setStarting] = useState(false)
  const [problem, setProblem] = useState<string>()
  // At once, where the state is only there with the next drawing: two presses
  // before it would start, and pay for, two runs.
  const isBusy = useRef(false)
  const isHere = useRef(false)
  useEffect(() => {
    isHere.current = true
    return () => void (isHere.current = false)
  }, [])

  async function start(request: RunRequest): Promise<boolean> {
    if (isBusy.current) return true
    isBusy.current = true
    setStarting(true)
    setProblem(undefined)
    try {
      const { id, kind } = await api.post<JobInfo>('/api/runs', request)
      if (isHere.current) navigate(`/${kind}/${encodeURIComponent(id)}`)
      return true
    } catch (err) {
      setProblem((err as ApiError).message)
      return false
    } finally {
      isBusy.current = false
      setStarting(false)
    }
  }
  return { start, isStarting, problem }
}
