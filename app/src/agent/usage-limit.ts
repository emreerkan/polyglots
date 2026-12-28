// Whether an agent failed because the account behind it has used up what its
// plan allows, told by the agent's own words in the reason of a failed batch.
//
// Narrow on purpose. Nobody is asked to report such a failure (problemRuns in
// src/report/send.ts), so a wording taken for a limit by mistake hides a real
// fault, and one that is not known costs a key press. So: only the words that
// are known, only where an agent speaks for itself, and never in an answer it
// gave, which can quote a catalogue. A 429 for too many requests at once is not
// among them, as it passes by itself.
//
// Antigravity has no entry. No failure of its own over a limit was ever
// recorded, and its source is closed, so its `/usage` is asked after a failed
// batch instead (quotaRecheck in agy-check.ts).

export interface UsageLimit {
  service: 'Claude' | 'Codex'
  /** When it is over, as the agent writes it. */
  until?: string
}

// Where the words of a failure begin: after what spawnAgent and the readers in
// providers.ts and codex.ts put before them, or in the JSON that was printed.
// Codex prints an event a line, and a "message" can also be what a tool was
// asked, so it counts only in the two events that say a turn has failed.
const CLAUDE = /^claude (?:reported an error: |exited with [^;]{1,40}; (?:stderr: [^]*?; )?std(?:out|err): (?:\{[^]*?"result":")?)/
const CODEX = /^codex (?:failed: |exited with [^;]{1,40}; (?:stderr: [^]*?; )?std(?:out|err): (?:[^]*?"type":"(?:error|turn\.failed)"[^}\n]*?"message":")?)/

// The first is the stand-in's in test/fixtures/fake-claude, from a Claude Code of
// 2026. The others are the messages under "Usage limits" in
// https://code.claude.com/docs/en/errors, read on 2026-12-29.
const CLAUDE_LIMIT = new RegExp(
  "^(?:Claude usage limit reached|You['’]ve hit your (?:(?:session|weekly|Opus|Sonnet|(?:(?:individual|org['’]s|channel['’]s) )?monthly spend|individual (?:spend|usage)) limit|team['’]s shared budget))",
)
// UsageLimitReachedError, QuotaExceeded and APISpendLimitExceeded in
// https://github.com/openai/codex, codex-rs/protocol/src/error.rs at cfbdbdcc.
const CODEX_LIMIT =
  /^(?:You['’]ve hit your usage limit|Your workspace is out of credits|You hit your spend cap set |Quota exceeded\. Check your plan and billing details|Your API (?:key|project|organization) has reached its spend limit)/

const CLAUDE_UNTIL = /^(?: · resets ([^·"\\\n;]{1,60})|\. Your limit will reset at ([^"\\\n;]{1,40}?)\.(?=$|["\\\s;]))/
const CODEX_UNTIL = /\btry again at ([^"\\\n;]{1,40}?)\.(?=$|["\\\s;])/i

/** The limit that this reason of a failed batch is about, or undefined for every other. */
export function usageLimitIn(reason: string): UsageLimit | undefined {
  const isClaude = reason.startsWith('claude ')
  const start = (isClaude ? CLAUDE : CODEX).exec(reason)?.[0]
  if (start === undefined) return undefined
  const said = reason.slice(start.length)
  const limit = (isClaude ? CLAUDE_LIMIT : CODEX_LIMIT).exec(said)?.[0]
  if (limit === undefined) return undefined
  const found = (isClaude ? CLAUDE_UNTIL : CODEX_UNTIL).exec(said.slice(limit.length))
  const until = (found?.[1] ?? found?.[2])?.trim()
  // Half of a time is worse than none.
  return { service: isClaude ? 'Claude' : 'Codex', ...(until === undefined || until === '' || until.includes('…') ? {} : { until }) }
}
