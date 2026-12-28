import { useEffect, useState } from 'react'

const TICK_MS = 1000

/**
 * The time, once a second, while something goes on. For the one small component
 * that shows it, since what calls this is drawn again each second. It reads the
 * clock and counts nothing: a window in the background gets far fewer ticks.
 */
export function useNow(isGoing: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!isGoing) return
    const look = (): void => setNow(Date.now())
    look()
    const timer = setInterval(look, TICK_MS)
    return () => clearInterval(timer)
  }, [isGoing])
  return now
}
