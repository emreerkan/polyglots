import { useEffect, useRef } from 'react'
import type { SetupWorks } from '../../../src/serve/api-types.js'
import { useApi, type Loaded } from '../../lib/use-api.js'

const LOOK_MS = 1000

/**
 * The work that goes on in the server. That it starts or ends is told, and how
 * far it is, is asked for, once a second while there is any: a notice for each
 * piece of an import would have the whole page count its setup anew each time.
 */
export function useWorks(): Loaded<SetupWorks> {
  const works = useApi<SetupWorks>('/api/setup/works', { on: ['setup'] })
  const { reload } = works
  const isGoing = Object.values(works.data ?? {}).some((work) => work.state === 'running')
  useEffect(() => {
    if (!isGoing) return
    const timer = setInterval(reload, LOOK_MS)
    return () => clearInterval(timer)
  }, [isGoing, reload])
  return works
}

/** Whether this was seen to go on. What ended before the screen was opened is shown, and not read out as news. */
export function useWasGoing(work: { state: string } | undefined): boolean {
  const was = useRef(false)
  useEffect(() => {
    if (work?.state === 'running') was.current = true
  })
  return was.current
}
