import type { JobEvent } from '../../src/serve/api-types.js'
import { strings } from './strings.js'

const SIGN_IN = 'claude auth login|codex login|agy login'
const COMMAND = `(?:polyglots (?:config|setup|rules|glossary|template|tm|models|doctor|review|translate|fetch|serve)|ollama (?:serve|pull|run)|${SIGN_IN}|agy (?:mcp|models))\\b`
const IN_BRACKETS = new RegExp(`\\s*\\([^()]*${COMMAND}[^()]*\\)`, 'g')
const HAS_COMMAND = new RegExp(COMMAND)
const SIGNS_IN = new RegExp(`\\b(claude|codex|agy)(?= (?:auth )?login\\b)`)

/**
 * What a run said, as it is shown in this window: without the sentences that
 * tell a reader what to type into a terminal. The command line writes its
 * warnings and refusals for both, and whoever reads this has no terminal. The
 * command to sign in has words in its place, since without them nobody would
 * know what to do. A message that is nothing but another command stays, since
 * no word at all is worse.
 */
export function inWindow(message: string): string {
  const agent = SIGNS_IN.exec(message)?.[1] as keyof typeof strings.signIn | undefined
  const said = message.replace(IN_BRACKETS, '').split(/(?<=[.!?])\s+/).filter((sentence) => !HAS_COMMAND.test(sentence)).join(' ')
  if (agent === undefined) return said === '' ? message : said
  return `${said === '' || /[.!?]$/.test(said) ? said : `${said}.`} ${strings.signIn[agent]}`.trim()
}

/** What a run said in words: its warnings, or what went wrong. */
export const messagesOf = (events: ReadonlyArray<JobEvent>, type: 'warning' | 'error'): string[] =>
  events.flatMap(({ event }) => (event.type === type && typeof event.message === 'string' ? [inWindow(event.message)] : []))
