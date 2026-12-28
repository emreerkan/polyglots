import { useEffect, useRef } from 'react'
import type { PartsAnswer, SetupWorks } from '../../src/serve/api-types.js'
import { useApi, type Loaded } from '../lib/use-api.js'

const LOOK_MS = 1000

/**
 * That work in the server starts or ends is told, and how far it is, is asked
 * for, once a second while there is any: a notice for each piece of an import
 * would have the whole page count its setup anew each time.
 */
function useProgress<T>({ data, reload, ...rest }: Loaded<T>, isGoing: (data: T) => boolean): Loaded<T> {
  const goes = data !== undefined && isGoing(data)
  useEffect(() => {
    if (!goes) return
    const timer = setInterval(reload, LOOK_MS)
    return () => clearInterval(timer)
  }, [goes, reload])
  return { data, reload, ...rest }
}

const isRunning = (all: object): boolean => (Object.values(all) as Array<{ state: string }>).some(({ state }) => state === 'running')

/** The work that goes on in the server, and how the last of each kind ended. */
export const useWorks = (): Loaded<SetupWorks> => useProgress(useApi<SetupWorks>('/api/setup/works', { on: ['setup'] }), isRunning)

/** How the glossary, the memory and the rules of the locale stand. */
export const useParts = (): Loaded<PartsAnswer> => useProgress(useApi<PartsAnswer>('/api/setup/parts', { on: ['setup', 'settings'] }), ({ parts = {} }) => isRunning(parts))

/** Whether this was seen to go on. What ended before the screen was opened is shown, and not read out as news. */
export function useWasGoing(work: { state: string } | undefined): boolean {
  const was = useRef(false)
  useEffect(() => {
    if (work?.state === 'running') was.current = true
  })
  return was.current
}
