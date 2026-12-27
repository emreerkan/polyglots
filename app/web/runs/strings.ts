import type { JobInfo, JobKind } from '../../src/serve/api-types.js'

const KINDS: Record<JobKind, string> = { review: 'Review', translate: 'Translation', fetch: 'Fetch' }
const ENDED: Partial<Record<JobInfo['state'], string>> = { stopped: 'stopped', failed: 'failed', lost: 'broke off' }

/** The words that belong to every run, whatever it does. */
export const strings = {
  states: { running: 'Running', paused: 'Paused', stopping: 'Stopping', done: 'Finished', stopped: 'Stopped', failed: 'Failed', lost: 'Broke off' },
  elsewhere: 'In a terminal',

  pause: 'Pause',
  resume: 'Resume',
  stop: 'Stop',
  goOn: 'Go on',
  stopIt: 'Stop it',
  end: 'End it now',
  endTitle: 'End it now?',
  endWhat: 'The batch in progress is lost, with what it has cost. What was finished before it is kept.',
  letItFinish: 'Let it finish',
  stopsItself: 'This run stops by itself',
  stopsItselfWhat: 'It ends after the batch in progress. What was finished is kept.',
  noReason: 'It gave no reason.',

  notify: 'Notify me when it ends',
  willNotify: 'You get a notification when a run ends and polyglots is not in front.',
  notification: ({ kind, state, title }: JobInfo) => ({
    title: `${KINDS[kind]} ${ENDED[state] ?? 'finished'}`,
    body: state === 'failed' || state === 'lost' ? `${title}\nOpen it to see why.` : title,
  }),

  looking: 'Looking for the file',
  gone: 'The file with the result is not in your folder any more.',
  changed: (at: string) => `This file was changed after this run ended, on ${at}. A later run writes to the same file, so it may not be what this one left.`,
  download: 'Download',
  reveal: 'Show in folder',
  notRevealed: 'The folder could not be opened on this computer.',
}
