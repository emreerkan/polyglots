import { useEffect, useRef, useState } from 'react'
import type { SignInRequest, SignInRequests as Answer } from '../../src/serve/api-types.js'
import { api, ApiError } from '../lib/api.js'
import { session } from '../lib/session.js'
import { problemOf } from '../lib/use-action.js'
import { useApi } from '../lib/use-api.js'
import { Button, Dialog, Digits, useToast } from '../ui/index.js'
import { strings } from './strings.js'

// A window in the same browser has the token as soon as this page has stored
// it, and takes its request back. Nobody is to be asked about that one.
const GRACE_MS = 2000
// Between two questions, whose buttons stand in the same place: the second
// press of a double click, or one meant for a request that has just gone,
// must not allow a window whose number nobody has read.
const PAUSE_MS = 700
// And before a question can be answered with Allow. Whoever asks chooses when
// it comes up, and could do so again and again until it is under a click that
// was meant for the page. The dialog itself has the focus, and no button, so
// no key can do it either. To refuse is possible at once.
const READ_MS = 700

/** Asks the person about each window that waits to be signed in, one after the other. */
export function SignInRequests() {
  const { data } = useApi<Answer>('/api/session/requests', { on: ['session'] })
  const toast = useToast()
  // The list still has them until the server's notice is here.
  const [answered, setAnswered] = useState<ReadonlyArray<string>>([])
  const [askedKey, setAskedKey] = useState<string>()
  const closedAt = useRef(-Infinity)
  const request = data?.requests.find((r) => !answered.includes(r.key))
  const key = request?.key

  useEffect(() => {
    if (key === undefined) return
    const from = Math.max((session.signedInAt() ?? -Infinity) + GRACE_MS, closedAt.current + PAUSE_MS)
    const timer = setTimeout(() => setAskedKey(key), Math.max(0, from - performance.now()))
    return () => {
      clearTimeout(timer)
      closedAt.current = performance.now()
      setAskedKey(undefined)
    }
  }, [key])

  if (request === undefined || askedKey !== request.key) return null

  const answer = (word: 'allow' | 'deny'): void => {
    setAnswered((had) => [...had, request.key])
    api.post(`/api/session/requests/${request.key}/${word}`).catch((error: unknown) => {
      toast(problemOf(error), { tone: 'danger' })
      // Not one that is gone. Any other is still to be answered.
      if (!(error instanceof ApiError && error.status === 404)) setAnswered((had) => had.filter((k) => k !== request.key))
    })
  }
  return <Question key={request.key} request={request} onAnswer={answer} />
}

function Question({ request, onAnswer }: { request: SignInRequest; onAnswer: (word: 'allow' | 'deny') => void }) {
  const [isReadable, setReadable] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setReadable(true), READ_MS)
    return () => clearTimeout(timer)
  }, [])
  return (
    <Dialog
      title={strings.asksToSignIn}
      isWarning
      isOpen
      // The cross. Whoever closes the question did not allow it.
      onClose={() => onAnswer('deny')}
      actions={
        <>
          <Button onPress={() => onAnswer('deny')}>{strings.dontAllow}</Button>
          <Button variant="primary" isDisabled={!isReadable} onPress={() => onAnswer('allow')}>{strings.allow}</Button>
        </>
      }
    >
      <Digits value={request.number} />
      <p>{request.agent}</p>
      <p>{strings.asksWhich}</p>
    </Dialog>
  )
}
