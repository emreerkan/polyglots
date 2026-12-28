import type { JobEvent } from '../../src/serve/api-types.js'

const COMMAND = '(?:polyglots (?:config|setup|rules|glossary|template|tm|models|doctor|review|translate|fetch|serve)|ollama (?:serve|pull|run))\\b'
const IN_BRACKETS = new RegExp(`\\s*\\([^()]*${COMMAND}[^()]*\\)`, 'g')
const HAS_COMMAND = new RegExp(COMMAND)

/**
 * What a run said, as it is shown in this window: without the sentences that
 * tell a reader what to type into a terminal. The command line writes its
 * warnings and refusals for both, and whoever reads this has no terminal. One
 * that is nothing but such a sentence stays, since no word at all is worse.
 */
export function inWindow(message: string): string {
  const said = message.replace(IN_BRACKETS, '').split(/(?<=[.!?])\s+/).filter((sentence) => !HAS_COMMAND.test(sentence)).join(' ')
  return said === '' ? message : said
}

/** What a run said in words: its warnings, or what went wrong. */
export const messagesOf = (events: ReadonlyArray<JobEvent>, type: 'warning' | 'error'): string[] =>
  events.flatMap(({ event }) => (event.type === type && typeof event.message === 'string' ? [inWindow(event.message)] : []))
