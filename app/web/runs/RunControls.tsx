import Pause from 'lucide-react/icons/pause'
import Play from 'lucide-react/icons/play'
import Square from 'lucide-react/icons/square'
import { useState, type ReactNode } from 'react'
import type { ControlRequest, JobEvent, JobInfo } from '../../src/serve/api-types.js'
import { api } from '../lib/api.js'
import { useAction } from '../lib/use-action.js'
import { Actions, Button, Callout, Dialog } from '../ui/index.js'
import { inWindow } from './messages.js'
import { NotifyButton } from './RunNotifications.js'
import { strings } from './strings.js'

type Word = ControlRequest['word']

const INTENTS: Record<string, 'pause' | 'stop' | undefined> = { paused: 'pause', resumed: undefined, stopping: 'stop' }

/** The run stops itself, because the agent refused to go on. The same event without the cause is the person's own stop. */
const isRefusal = ({ event }: JobEvent): boolean => event.type === 'stopping' && event.cause === 'refused'

/** One of the words, heard. Not that a run, or one file of it, gave up by itself: nobody told it that, and in a run over several files the others go on. */
const isWord = ({ event }: JobEvent): boolean => event.type in INTENTS && event.cause !== 'failed'

/**
 * What the person told the run, and it has heard. It obeys between two
 * batches, so it can go on for minutes. The server knows of a stop before the
 * run does. A run that stops itself was told nothing: see refusalOf.
 */
export function intentOf(job: JobInfo, events: ReadonlyArray<JobEvent>): 'pause' | 'stop' | undefined {
  const isRefused = events.some(isRefusal)
  if (job.state === 'stopping' && !isRefused) return 'stop'
  const said = events.filter((one) => isWord(one) && !isRefusal(one)).at(-1)
  const intent = said && INTENTS[said.event.type]
  // It is leaving, whatever a pause from before said.
  return isRefused && intent === 'pause' ? undefined : intent
}

/**
 * Why the run stops itself, in the words it gave, or undefined when it does
 * not. An `error` event alone does not say so: in a run over several files it
 * can be about one of them, and the others go on.
 */
export function refusalOf(events: ReadonlyArray<JobEvent>): string | undefined {
  const at = events.findIndex(isRefusal)
  if (at < 0) return undefined
  const said = events.slice(0, at).filter(({ event }) => event.type === 'error').at(-1)?.event.message
  return typeof said === 'string' ? inWindow(said) : strings.noReason
}

export interface RunControlsProps {
  job: JobInfo
  events: ReadonlyArray<JobEvent>
  /** The question before a stop: "Stop this review?" */
  stopTitle: string
  /** What becomes of the work, under the question. */
  children: ReactNode
  /** The run was told something, so its state may be another: `reload` of useJob. */
  onControlled: () => void
}

/**
 * Pause or resume (p), and stop (x), which asks first. A run that stops can be
 * ended at once instead, after a question of its own. It also says when the
 * run stops by itself, and why. For a run that goes on. The button that asks
 * for notifications stands here too, so every kind of run has it.
 */
export function RunControls({ job, events, stopTitle, children, onControlled }: RunControlsProps) {
  const [asking, setAsking] = useState<'stop' | 'end'>()
  // The run looks for a word once a second and answers with an event. Until
  // then the button waits, or a second press would send the same word again.
  const answers = events.filter(isWord).length
  const [sent, setSent] = useState<{ word: Word; answers: number }>()
  const [isEnding, setEnding] = useState(false)
  const [lastWord, setLastWord] = useState<Word>()
  const tell = async (word: Word): Promise<void> => {
    await api.post<JobInfo>(`/api/runs/${encodeURIComponent(job.id)}/control`, { word } satisfies ControlRequest)
    onControlled()
  }
  // One for each button, or a stop that is pressed while a pause is on its way
  // would be taken for the second press of that one, and be lost.
  const pause = useAction(tell)
  const stop = useAction(tell)
  const end = useAction(tell)
  const problem = { pause, resume: pause, stop, end }[lastWord ?? 'pause'].problem

  const refusal = refusalOf(events)
  const isLeaving = job.state === 'stopping' || refusal !== undefined
  const isWaiting = sent !== undefined && sent.answers === answers
  const intent = intentOf(job, events)
  const isStopping = isLeaving || intent === 'stop' || (isWaiting && sent.word === 'stop')
  const isPausing = intent === 'pause'

  async function send(action: typeof pause, word: 'pause' | 'resume' | 'stop'): Promise<void> {
    setSent({ word, answers })
    setLastWord(word)
    if (!(await action.run(word))) setSent(undefined)
  }
  // No event answers this one. The run is gone in a moment, and with it this.
  async function endNow(): Promise<void> {
    setLastWord('end')
    if (await end.run('end')) setEnding(true)
  }
  const close = (): void => setAsking(undefined)

  return (
    <>
      {refusal !== undefined && <Callout tone="danger" title={strings.stopsItself} isAnnounced><p>{refusal}</p><p>{strings.stopsItselfWhat}</p></Callout>}
      <Actions>
        <Button icon={isPausing ? Play : Pause} shortcut="p" isPending={isWaiting && !isStopping} isDisabled={isStopping} onPress={() => void send(pause, isPausing ? 'resume' : 'pause')}>
          {isPausing ? strings.resume : strings.pause}
        </Button>
        <Button icon={Square} shortcut="x" isDisabled={isStopping} onPress={() => setAsking('stop')}>{strings.stop}</Button>
        {(isLeaving || intent === 'stop') && <Button isPending={end.isPending || isEnding} onPress={() => setAsking('end')}>{strings.end}</Button>}
        <NotifyButton />
      </Actions>
      {problem !== undefined && <Callout tone="danger" isAnnounced>{problem}</Callout>}
      <Dialog
        title={stopTitle}
        isWarning
        isOpen={asking === 'stop'}
        onClose={close}
        actions={
          <>
            <Button onPress={close}>{strings.goOn}</Button>
            <Button
              variant="danger"
              onPress={() => {
                close()
                void send(stop, 'stop')
              }}
            >
              {strings.stopIt}
            </Button>
          </>
        }
      >
        {children}
      </Dialog>
      <Dialog
        title={strings.endTitle}
        isWarning
        isOpen={asking === 'end'}
        onClose={close}
        actions={
          <>
            <Button onPress={close}>{strings.letItFinish}</Button>
            <Button
              variant="danger"
              onPress={() => {
                close()
                void endNow()
              }}
            >
              {strings.end}
            </Button>
          </>
        }
      >
        {strings.endWhat}
      </Dialog>
    </>
  )
}
