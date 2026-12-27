import { useEffect, useState } from 'react'
import { BarePage, Callout, EmptyState } from '../ui/index.js'
import { strings } from './strings.js'

// How long a browser may take to open a tab before the person is told of
// another way.
const PATIENCE_MS = 4000

/** All there is while the window has no session. It goes away by itself: see web/lib/session.ts. */
export function SigningIn({ isTabOpening }: { isTabOpening: boolean }) {
  const [isLate, setLate] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [])
  return (
    <BarePage>
      <EmptyState title={strings.signingIn} isPage>{strings.signingInHow}</EmptyState>
      {(isLate || !isTabOpening) && (
        <Callout isAnnounced>
          {strings.noTabBefore}<code>{strings.noTabCommand}</code>{strings.noTabAfter}
        </Callout>
      )}
    </BarePage>
  )
}
