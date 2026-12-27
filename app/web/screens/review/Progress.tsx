import Pause from 'lucide-react/icons/pause'
import Play from 'lucide-react/icons/play'
import Square from 'lucide-react/icons/square'
import { useState } from 'react'
import type { ControlRequest, JobEvent, JobInfo } from '../../../src/serve/api-types.js'
import { barDone, barTotal, type ReviewProgressState } from '../../../src/progress/review.js'
import { api, type ApiError } from '../../lib/api.js'
import { Actions, Button, Dialog, Panel, ProgressBar, useToast, type ProgressBarProps } from '../../ui/index.js'
import { Counts } from './Counts.js'
import { strings } from './strings.js'

/** Where the bar is, and what it says: the words of the terminal app's line. */
function barOf(state: ReviewProgressState, intent: 'pause' | 'stop' | undefined): ProgressBarProps {
  if (!state.started) return { label: strings.starting }
  const done = barDone(state)
  const total = barTotal(state)
  const isPaused = state.paused && intent === 'pause'
  if (total === 0) {
    if (isPaused) return { label: strings.pausedFirst, value: 0, max: 1, isPaused }
    return { label: strings.checkingRules, ...(intent === undefined ? {} : { note: intent === 'stop' ? strings.stopping : strings.willPauseFirst }) }
  }
  const at = { value: done, max: total, isPaused }
  if (isPaused) return { ...at, label: strings.pausedAfter(done, total) }
  const label = state.inFlight ? strings.batchOf(state.skippedBatches + state.batchIndex, total) : strings.batchesDone(done, total)
  const note =
    intent === 'stop' ? (state.inFlight ? strings.willStop : strings.stopping)
    : intent === 'pause' ? strings.willPause
    : state.remainingMs === undefined ? undefined
    : strings.left(state.remainingMs)
  return { ...at, label, ...(note === undefined ? {} : { note }) }
}

const isAnswer = ({ event: { type } }: JobEvent): boolean => type === 'paused' || type === 'resumed' || type === 'stopping'

interface ProgressProps {
  job: JobInfo
  state: ReviewProgressState
  events: ReadonlyArray<JobEvent>
  /** The run was told something, so its state may be another. */
  onControlled: () => void
}

export function Progress({ job, state, events, onControlled }: ProgressProps) {
  const toast = useToast()
  const [isAsking, setAsking] = useState(false)
  // The run looks for a word once a second and answers with an event. Until
  // then the button waits, or a second press would send the same word again.
  const answers = events.filter(isAnswer).length
  const [sent, setSent] = useState<{ word: ControlRequest['word']; answers: number }>()
  const isWaiting = sent !== undefined && sent.answers === answers

  // The server knows of a stop before the run does.
  const intent = job.state === 'stopping' ? 'stop' : state.intent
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
    <Panel>
      <ProgressBar {...barOf(state, intent)} />
      <Counts state={state} />
      <Actions>
        <Button icon={isPausing ? Play : Pause} shortcut="p" isPending={isWaiting && !isStopping} isDisabled={isStopping} onPress={() => void send(isPausing ? 'resume' : 'pause')}>
          {isPausing ? strings.resume : strings.pause}
        </Button>
        <Button icon={Square} shortcut="x" isDisabled={isStopping} onPress={() => setAsking(true)}>{strings.stop}</Button>
      </Actions>
      <Dialog
        title={strings.stopTitle}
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
        {strings.stopWhat}
      </Dialog>
    </Panel>
  )
}
