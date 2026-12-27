import Pause from 'lucide-react/icons/pause'
import Play from 'lucide-react/icons/play'
import Square from 'lucide-react/icons/square'
import { useState, type ReactNode } from 'react'
import type { ControlRequest, JobEvent, JobInfo } from '../../src/serve/api-types.js'
import { api, type ApiError } from '../lib/api.js'
import { Actions, Button, Dialog, useToast } from '../ui/index.js'
import { strings } from './strings.js'

const INTENTS: Record<string, 'pause' | 'stop' | undefined> = { paused: 'pause', resumed: undefined, stopping: 'stop' }

/**
 * What the run was told and has heard. It obeys between two batches, so it can
 * go on for minutes. The server knows of a stop before the run does.
 */
export function intentOf(job: JobInfo, events: ReadonlyArray<JobEvent>): 'pause' | 'stop' | undefined {
  if (job.state === 'stopping') return 'stop'
  const said = events.filter(({ event }) => event.type in INTENTS).at(-1)
  return said && INTENTS[said.event.type]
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

/** Pause or resume (p), and stop (x), which asks first. For a run that goes on. */
export function RunControls({ job, events, stopTitle, children, onControlled }: RunControlsProps) {
  const toast = useToast()
  const [isAsking, setAsking] = useState(false)
  // The run looks for a word once a second and answers with an event. Until
  // then the button waits, or a second press would send the same word again.
  const answers = events.filter(({ event }) => event.type in INTENTS).length
  const [sent, setSent] = useState<{ word: ControlRequest['word']; answers: number }>()
  const isWaiting = sent !== undefined && sent.answers === answers
  const intent = intentOf(job, events)
  const isStopping = intent === 'stop' || (isWaiting && sent.word === 'stop')
  const isPausing = intent === 'pause'

  async function send(word: ControlRequest['word']): Promise<void> {
    setSent({ word, answers })
    try {
      await api.post<JobInfo>(`/api/runs/${encodeURIComponent(job.id)}/control`, { word } satisfies ControlRequest)
      onControlled()
    } catch (err) {
      setSent(undefined)
      toast((err as ApiError).message, { tone: 'danger' })
    }
  }

  return (
    <>
      <Actions>
        <Button icon={isPausing ? Play : Pause} shortcut="p" isPending={isWaiting && !isStopping} isDisabled={isStopping} onPress={() => void send(isPausing ? 'resume' : 'pause')}>
          {isPausing ? strings.resume : strings.pause}
        </Button>
        <Button icon={Square} shortcut="x" isDisabled={isStopping} onPress={() => setAsking(true)}>{strings.stop}</Button>
      </Actions>
      <Dialog
        title={stopTitle}
        isWarning
        isOpen={isAsking}
        onClose={() => setAsking(false)}
        actions={
          <>
            <Button onPress={() => setAsking(false)}>{strings.goOn}</Button>
            <Button
              variant="danger"
              onPress={() => {
                setAsking(false)
                void send('stop')
              }}
            >
              {strings.stopIt}
            </Button>
          </>
        }
      >
        {children}
      </Dialog>
    </>
  )
}
