import { reasonIn } from '../logs/excerpt.js'
export type { DraftEngineName } from '../types.js'
import type { DraftEngineName } from '../types.js'

export class DraftQuotaError extends Error {
  override readonly name = 'DraftQuotaError'
  constructor(
    readonly engine: DraftEngineName,
    message: string,
    cause?: unknown,
  ) {
    super(`${engine}: ${message}`, { cause })
  }
}

export class DraftRateLimitError extends Error {
  override readonly name = 'DraftRateLimitError'
  constructor(
    readonly engine: DraftEngineName,
    message: string,
    cause?: unknown,
  ) {
    super(`${engine}: ${message}`, { cause })
  }
}

export type DraftLimitError = DraftQuotaError | DraftRateLimitError

/** A limit of the service, which the next batch would meet too: no reason to try again, nor to go on. */
export const isDraftLimit = (err: unknown): err is DraftLimitError =>
  err instanceof DraftQuotaError || err instanceof DraftRateLimitError

const SERVICE: Record<string, string> = { deepl: 'DeepL', openai: 'OpenAI' }

/**
 * What a limit means to the person who started the run, in a line. Of a used
 * quota the service says no more than that, in words of its own, which the
 * run's log keeps. Of a rate limit it can say how long to wait, so that is kept.
 */
export function limitReason(err: DraftLimitError): string {
  const service = SERVICE[err.engine] ?? err.engine
  if (err instanceof DraftQuotaError) return `The quota of ${service} is used`
  const said = reasonIn(err.message.slice(err.engine.length + 1))
  return `${service} takes no more requests for now${said === undefined ? '' : `: ${said}`}`
}
