import type { JobEvent } from '../../src/serve/api-types.js'
import { strings } from './strings.js'

// Not "codex login status", which only asks, nor "agy models" where a message
// speaks of it: those are no words to type.
const SIGN_IN = 'claude auth login|codex login(?! status)|agy login'
const COMMAND = `(?:polyglots (?:config|setup|rules|glossary|template|tm|models|doctor|review|translate|fetch|serve)|ollama (?:serve|pull|run)|${SIGN_IN}|agy mcp|[Rr]un agy models)\\b`
const IN_BRACKETS = new RegExp(`\\s?\\([^()]*${COMMAND}[^()]*\\)`, 'g')
const HAS_COMMAND = new RegExp(COMMAND)
const SIGNS_IN = new RegExp(`\\b(?:${SIGN_IN})\\b`)
// Far longer than anything polyglots says itself. An agent's own words can be
// in a message, and the patterns above take their time over a very long one.
const MAX_LENGTH = 2000

/**
 * What a run said, as it is shown in this window: without the sentences that
 * tell a reader what to type into a terminal. The command line writes its
 * warnings and refusals for both, and whoever reads this has no terminal. The
 * command to sign in has words in its place, since without them nobody would
 * know what to do. A message that is nothing but another command stays, since
 * no word at all is worse.
 */
export function inWindow(whole: string): string {
  const message = whole.length > MAX_LENGTH ? `${whole.slice(0, MAX_LENGTH)}…` : whole
  const agent = SIGNS_IN.exec(message)?.[0].split(' ')[0] as keyof typeof strings.signIn | undefined
  const said = message.replace(IN_BRACKETS, '').split(/(?<=[.!?])\s+/).filter((sentence) => !HAS_COMMAND.test(sentence)).join(' ').trim()
  if (agent === undefined) return said === '' ? message : said
  return `${said === '' || /[.!?]$/.test(said) ? said : `${said}.`} ${strings.signIn[agent]}`.trim()
}

/** What a run said in words: its warnings, or what went wrong. */
export const messagesOf = (events: ReadonlyArray<JobEvent>, type: 'warning' | 'error'): string[] =>
  events.flatMap(({ event }) => (event.type === type && typeof event.message === 'string' ? [inWindow(event.message)] : []))
