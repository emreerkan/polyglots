import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { usageLimitIn } from '../agent/usage-limit.js'
import { batchFailures, endCause, getRun, limitedBatches } from '../jobs/index.js'
import { logsDir, runLogStem } from '../logs/paths.js'
import { dataDir } from '../paths.js'
import type { PolyglotsConfig } from '../types.js'
import { oneLine } from './build.js'

export const DEFAULT_REPORTS_URL = 'https://ada.tools/polyglots/api/reports'

// Long enough for a megabyte on a slow line, short enough that a server that
// accepts the connection and never answers does not hold the terminal after
// the summary has already been printed. fetch has no timeout of its own.
const SEND_TIMEOUT_MS = 30_000

/** Where a report goes. Overridable so tests, and anyone self-hosting the endpoint, can point it elsewhere. */
export function reportsUrl(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.POLYGLOTS_REPORTS_URL?.trim()
  return value ? value : DEFAULT_REPORTS_URL
}

// The run log's last run-end line. Last rather than first: the line is
// written once, but a log is appended to, and the end that counts is the one
// nearest the bottom.
function runEndReason(startedAt: number, runId: number): unknown {
  let text: string
  try {
    text = readFileSync(join(logsDir(), `${runLogStem(startedAt, runId)}.jsonl`), 'utf8')
  } catch {
    return undefined
  }
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!
    if (!line.includes('"run-end"')) continue
    try {
      const value = JSON.parse(line) as { kind?: unknown; reason?: unknown }
      if (value.kind === 'run-end') return value.reason
    } catch {
      // A torn line: keep looking above it.
    }
  }
  return undefined
}

/**
 * The runs among `runIds` that had a problem the person could see: a batch
 * given up (a final batch_failure row), a run that ended `failed`, or one the
 * failure breaker stopped. Not a run the person stopped, and not an attempt
 * the retry rescued, which leaves only non-final rows behind. Nor one that a
 * used quota or a rate limit of the draft engine ended, or that the agent
 * refused before its first batch, though these have failed: that is between the
 * person and the service. A batch given up before it counts as in any other run.
 *
 * So is a batch that was given up for the usage limit of the AI account, and a
 * run that ended on nothing but such batches. One batch among them with another
 * reason, or one whose reason is not known for a limit, and the run counts.
 *
 * The row says which it was (EndCause). Before 1.16.0 it did not, and called one
 * that the breaker had ended `stopped`, as for the person's own stop, so for a
 * row without a cause the log is asked.
 */
export function problemRuns(jobs: Database.Database, runIds: number[]): number[] {
  return runIds.filter((id) => {
    const row = getRun(jobs, id)
    if (!row) return false
    const givenUp = batchFailures(jobs, id).filter((f) => f.final)
    const limited = limitedBatches(jobs, id)
    // A draft is the engine's and not the agent's, whatever it says.
    if (givenUp.some((f) => f.phase === 'drafting' || (!limited.has(f.batch) && usageLimitIn(f.reason) === undefined))) return true
    const cause = endCause(jobs, id) ?? runEndReason(row.startedAt, id)
    // Given up for batches that are all accounted for above, if there are any.
    if (cause === 'breaker') return givenUp.length === 0
    return row.ending === 'failed' && cause !== 'limit' && cause !== 'provider'
  })
}

/** Whether to offer a report: there is a problem, and the person has not said never. Absent means ask. */
export function shouldOffer(config: Pick<PolyglotsConfig, 'problemReports'>, problems: number[]): boolean {
  return problems.length > 0 && config.problemReports !== 'never'
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

// An answer is an id or a sentence. Whoever sends more is not the endpoint, or
// has something wrong with it: 400 MB of it took the memory of a small computer.
const ANSWER_MAX_BYTES = 64 * 1024
// Shown and kept, so it is as long as a line can be read.
const WORDS_MAX = 200

/** The JSON of an answer. Throws for one that is none, or is too long. */
async function answerOf(res: Response): Promise<unknown> {
  const chunks: Uint8Array[] = []
  let size = 0
  // Leaving the loop early ends the connection.
  for await (const chunk of (res.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.length
    if (size > ANSWER_MAX_BYTES) throw new Error('The answer is too long.')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function errorFrom(res: Response): Promise<string> {
  try {
    const body = (await answerOf(res)) as { error?: unknown }
    // Quoted inside "Not sent: <message>. Saved as ...", which has its own
    // full stop, so one the server ends with would print as two.
    const message = typeof body.error === 'string' ? (oneLine(body.error, WORDS_MAX) ?? '').replace(/[.\s]+$/, '') : ''
    if (message !== '') return message
  } catch {
    // A proxy's HTML error page, or nothing at all: the status says enough.
  }
  return `the server answered ${res.status}`
}

export type SendResult = { ok: true; id: string } | { ok: false; message: string }

/**
 * Posts an encoded report (gzip JSON, as encodeReport makes it) and says how
 * it went. Never throws: every way of not sending is a message the caller
 * shows beside the path it saved the report to.
 */
export async function sendReport(
  fetchFn: typeof fetch,
  body: Buffer,
  env: NodeJS.ProcessEnv = process.env,
): Promise<SendResult> {
  const url = reportsUrl(env)
  let res: Response
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
      body: new Uint8Array(body),
      // Not followed: a 307 would have the whole report posted again to
      // wherever it points, and the person agreed to one address. A 302 drops
      // the body, and the page behind it would pass for a receipt. Handed back
      // and not made an error, whose words are those of a server that is not
      // there.
      redirect: 'manual',
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    })
  } catch {
    return { ok: false, message: `could not reach ${hostOf(url)}` }
  }
  if (res.status >= 300 && res.status < 400) {
    void res.body?.cancel().catch(() => {})
    return { ok: false, message: `${hostOf(url)} points to another address, and a report goes to no other` }
  }
  if (!res.ok) {
    const message = await errorFrom(res)
    // The hourly cap: nothing is wrong with the report, and the saved copy
    // can be sent later. Said even when the server's own message does not.
    if (res.status === 503 && !/try again later/i.test(message)) return { ok: false, message: `${message}; try again later` }
    return { ok: false, message }
  }
  try {
    const answer = (await answerOf(res)) as { id?: unknown }
    const id = typeof answer.id === 'string' ? oneLine(answer.id, WORDS_MAX) : undefined
    if (id !== undefined) return { ok: true, id }
  } catch {
    // Fall through: a 200 without an id is not a receipt.
  }
  return { ok: false, message: 'the server did not return a report id' }
}

/**
 * Keeps a report that could not be sent, as `report-<stem>.json.gz` in the
 * logs folder, where the 14-day prune already knows the name. Private to the
 * person: it can hold a contact line and, from a debug run, catalogue text.
 *
 * As a new file that then takes the name. Written to the name itself, it went
 * through a link that somebody had put there, and into a file that was there
 * already with whatever mode that one had.
 */
export function saveReport(body: Buffer, stem: string): string {
  mkdirSync(logsDir(), { recursive: true })
  const path = join(logsDir(), `report-${stem}.json.gz`)
  const partial = `${path}.${randomBytes(6).toString('hex')}.tmp`
  try {
    writeFileSync(partial, body, { mode: 0o600, flag: 'wx' })
    renameSync(partial, path)
  } catch (err) {
    rmSync(partial, { force: true })
    throw err
  }
  return path
}

// Beside the databases rather than in logs/, where the 14-day prune would
// delete it and the hint would come back every fortnight.
function offerHintFile(): string {
  return join(dataDir(), 'problem-report-hint')
}

/**
 * Whether the offer should still say how to turn it off. Said once, on the
 * first offer ever, not on every one: a person who has read it and kept the
 * offers wants the question, not the same footnote after every failed run.
 */
export function offerHintDue(): boolean {
  return !existsSync(offerHintFile())
}

/** Records that the hint was shown. A write that fails shows it again next time, which is harmless. */
export function markOfferHintShown(): void {
  try {
    mkdirSync(dataDir(), { recursive: true })
    writeFileSync(offerHintFile(), `${new Date().toISOString()}\n`)
  } catch {
    // See above.
  }
}
