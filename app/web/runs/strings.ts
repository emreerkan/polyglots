/** The words that belong to every run, whatever it does. */
export const strings = {
  states: { running: 'Running', paused: 'Paused', stopping: 'Stopping', done: 'Finished', stopped: 'Stopped', failed: 'Failed', lost: 'Broke off' },
  elsewhere: 'In a terminal',

  pause: 'Pause',
  resume: 'Resume',
  stop: 'Stop',
  goOn: 'Go on',
  stopIt: 'Stop it',

  looking: 'Looking for the file',
  gone: 'The file with the result is not in your folder any more.',
  changed: (at: string) => `This file was changed after this run ended, on ${at}. A later run writes to the same file, so it may not be what this one left.`,
  download: 'Download',
  reveal: 'Show in folder',
  notRevealed: 'The folder could not be opened on this computer.',
}
