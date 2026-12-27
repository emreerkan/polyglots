import type { JobInfo, RunRequest } from '../../src/serve/api-types.js'
import { useRouter } from '../app/router.js'
import { api } from '../lib/api.js'
import { useAction, useIsHere } from '../lib/use-action.js'

export interface StartRun {
  /** Starts the run and opens it. False when it did not start: `problem` says why. */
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
  const isHere = useIsHere()
  // Two presses in a row would start, and pay for, two runs: useAction sees to
  // that.
  const { run, isPending, problem } = useAction(async (request: RunRequest) => {
    const { id, kind } = await api.post<JobInfo>('/api/runs', request)
    if (isHere()) navigate(`/${kind}/${encodeURIComponent(id)}`)
  })
  return { start: run, isStarting: isPending, problem }
}
