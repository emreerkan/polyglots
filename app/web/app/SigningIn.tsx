import { useEffect, useState } from 'react'
import { session } from '../lib/session.js'
import { BarePage, Button, Callout, Digits, EmptyState } from '../ui/index.js'
import { strings } from './strings.js'

// How long a browser may take to open a tab before the person is told of
// another way.
const PATIENCE_MS = 4000

interface SigningInProps {
  isTabOpening: boolean
  number: string | undefined
  ended: 'denied' | 'expired' | undefined
}

/** All there is while the window has no session. It goes away by itself, unless it has ended: see web/lib/session.ts. */
export function SigningIn({ isTabOpening, number, ended }: SigningInProps) {
  const [isLate, setLate] = useState(false)
  useEffect(() => {
    // Anew for another try.
    setLate(false)
    const timer = setTimeout(() => setLate(true), PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [ended])
  return (
    <BarePage>
      {ended === undefined ? (
        <EmptyState title={strings.signingIn} isPage {...(number === undefined ? {} : { figure: <Digits value={number} /> })}>
          {number === undefined ? strings.signingInHow : strings.signingInNumber}
        </EmptyState>
      ) : (
        <EmptyState title={strings.notSignedIn} isPage action={<Button variant="primary" onPress={() => session.tryAgain()}>{strings.tryAgain}</Button>}>
          {ended === 'denied' ? strings.signInDenied : strings.signInExpired}
        </EmptyState>
      )}
      {(isLate || !isTabOpening) && (
        <Callout isAnnounced>
          {strings.noTabBefore}<code>{strings.noTabCommand}</code>{strings.noTabAfter}
        </Callout>
      )}
    </BarePage>
  )
}
