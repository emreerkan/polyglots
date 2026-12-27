import type { JobState, RunInfo } from '../../src/serve/api-types.js'
import { Tag, type Tone } from '../ui/index.js'
import { strings } from './strings.js'

// One that goes on is neither good nor bad yet, and one that was stopped is
// as the person wanted it.
const TONES: Record<JobState, Tone> = { running: 'neutral', paused: 'neutral', stopping: 'neutral', done: 'success', stopped: 'neutral', failed: 'danger', lost: 'warn' }

/** The state of a run, in a list of them. One of a terminal says only that. */
export function RunTag({ run }: { run: RunInfo }) {
  return 'elsewhere' in run ? <Tag>{strings.elsewhere}</Tag> : <Tag tone={TONES[run.state]}>{strings.states[run.state]}</Tag>
}
