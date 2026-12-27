import type { JobEvent } from '../../src/serve/api-types.js'

/** What a run said in words: its warnings, or what went wrong. */
export const messagesOf = (events: ReadonlyArray<JobEvent>, type: 'warning' | 'error'): string[] =>
  events.flatMap(({ event }) => (event.type === type && typeof event.message === 'string' ? [event.message] : []))
