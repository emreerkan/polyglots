import { useState } from 'react'
import type { ResetAnswer, SystemInfo } from '../../src/serve/api-types.js'
import { useRouter } from '../app/router.js'
import { api } from '../lib/api.js'
import { useAction } from '../lib/use-action.js'
import { Actions, Button, Callout, Dialog, useToast } from '../ui/index.js'
import { strings } from './strings.js'

export interface SettingsProblemProps {
  /** What the server says of it, or undefined while the page asks. */
  from: Pick<SystemInfo, 'problem' | 'hasBrokenSettings'> | undefined
  /** Has the screen ask again. */
  reload: () => void
}

/**
 * What is wrong with the settings, and the button that resets a file that
 * cannot be read, after a question. A screen has it always and not only with a
 * problem: the reset takes the problem away in every window at once, and what
 * the old file is called now has still to be said here.
 */
export function SettingsProblem({ from, reload }: SettingsProblemProps) {
  const toast = useToast()
  const { navigate } = useRouter()
  const [isAsking, setAsking] = useState(false)
  const [kept, setKept] = useState<Extract<ResetAnswer, { state: 'reset' }>>()
  const reset = useAction(async () => {
    const answer = await api.post<ResetAnswer>('/api/settings/reset', {})
    if (answer.state === 'reset') setKept(answer)
    else toast(strings.isReadable)
    reload()
  })
  // What it finds is said in words: with the file still broken nothing on the
  // page would change, as if the button did nothing.
  const check = useAction(async () => {
    const { hasBrokenSettings } = await api.get<SystemInfo>('/api/system/info')
    if (hasBrokenSettings === true) toast(strings.stillBroken, { tone: 'warn' })
    reload()
  })
  const close = (): void => setAsking(false)
  // As for a new person: the locale is gone with the settings.
  const goOn = (): void => {
    setKept(undefined)
    navigate('/setup')
  }

  return (
    <>
      {from?.problem !== undefined && (
        <Callout tone="danger" title={strings.title}>
          <p>{from.problem}</p>
          {from.hasBrokenSettings === true && <p>{strings.ways}</p>}
        </Callout>
      )}
      {from?.hasBrokenSettings === true && (
        <Actions>
          <Button isPending={check.isPending} onPress={() => void check.run()}>{strings.checkAgain}</Button>
          <Button variant="danger" isPending={reset.isPending} onPress={() => setAsking(true)}>{strings.reset}</Button>
        </Actions>
      )}
      {/* Also without the buttons: a reset that failed half way has taken the broken file away. */}
      {[check.problem, reset.problem].map((one, i) => one !== undefined && <Callout key={i} tone="danger" isAnnounced>{one}</Callout>)}
      <Dialog
        title={strings.resetAsk}
        isWarning
        isOpen={isAsking}
        onClose={close}
        actions={
          <>
            <Button onPress={close}>{strings.cancel}</Button>
            <Button
              variant="danger"
              onPress={() => {
                close()
                void reset.run()
              }}
            >
              {strings.reset}
            </Button>
          </>
        }
      >
        <p>{strings.lost}</p>
        <p>{strings.stays}</p>
        <p>{strings.copy}</p>
      </Dialog>
      <Dialog title={strings.isReset} isOpen={kept !== undefined} onClose={goOn} actions={<Button variant="primary" onPress={goOn}>{strings.setUp}</Button>}>
        <p>{strings.keptBefore}<code>{kept?.copy}</code>{strings.keptAfter}</p>
        {kept?.wasLink === true && <p>{strings.wasLink}</p>}
      </Dialog>
    </>
  )
}
