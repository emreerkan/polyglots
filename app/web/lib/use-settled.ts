import { useEffect, useState } from 'react'

/**
 * The value, once it has stayed the same for this long. For what is typed and
 * then asked of the server, which would be asked at each letter otherwise.
 */
export function useSettled<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}
