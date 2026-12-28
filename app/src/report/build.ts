import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import type Database from 'better-sqlite3'
import { parse as parseDotenv } from 'dotenv'
import { batchFailures, getRun } from '../jobs/index.js'
import { logsDir, mcpLogPath, runLogStem } from '../logs/paths.js'
import { SECRET_KEYS } from '../config.js'
import { secretsFile, serveSecretFile } from '../paths.js'
import { VERSION } from '../version.js'
import { CUT_MARK } from '../logs/excerpt.js'
import { maskKeyShapes } from './key-shapes.js'
import { encodedForms, environmentSecrets, plainWordMasker, withoutBreaks } from './secret-forms.js'

export interface ReportRun {
  runId: number
  command: string
  file: string
  startedAt: number
}

export interface Report {
  schema: 1
  polyglots: string
  node: string
  platform: string
  provider: { name: string; version?: string; model?: string }
  batchSize?: number
  parallel?: number
  runs: Array<{ row: unknown; failures: unknown[]; log: string; mcp: string; debug: Array<{ name: string; text: string }> }>
  contact?: string
  cut?: string[]
}

// What the reports endpoint accepts, sent and inflated. The inflated limit is
// checked here too: a report of highly repetitive debug output can gzip under
// a megabyte and still inflate past what the server will read, and a refusal
// after the upload is a worse answer than a cut before it.
export const REPORT_LIMIT_BYTES = 1_000_000
export const REPORT_INFLATED_LIMIT_BYTES = 8_000_000

// Names the limit that failed. A run log of repeated lines can gzip to a few
// kilobytes and still inflate past 8 MB; telling that person their report is
// "10 kB compressed, over the 1 MB limit" reads as a bug in the check. When
// both fail, the compressed one is named, since it is the one the upload hits
// first. Each size is given in the unit of its limit. The uncompressed one is
// rounded to a tenth, but never down to the limit itself: 8.04 MB shown as
// "8.0 MB, over the 8 MB limit" reads as a check that is wrong.
//
// No advice to turn debug mode off and run again, which the first draft gave.
// This is thrown only once every debug file is already cut to nothing, and
// debug mode never writes to the run log, so that advice could never make a
// report fit. What is left over the limit is the run logs and MCP lines.
export class ReportTooLarge extends Error {
  constructor(size: { sent: number; raw: number }) {
    const over =
      size.sent > REPORT_LIMIT_BYTES
        ? `${Math.ceil(size.sent / 1000)} kB compressed, over the ${REPORT_LIMIT_BYTES / 1_000_000} MB limit`
        : `${(Math.max(Math.round(size.raw / 100_000), REPORT_INFLATED_LIMIT_BYTES / 100_000 + 1) / 10).toFixed(1)} MB uncompressed, over the ${REPORT_INFLATED_LIMIT_BYTES / 1_000_000} MB uncompressed limit`
    super(`The problem report is ${over}, with every debug file already cut: the run logs and MCP lines alone are too large to send.`)
    this.name = 'ReportTooLarge'
  }
}

/** What is masked in a report beside what the redactor finds by itself. */
export interface RedactOptions {
  // The home folder to write as ~, beside os.homedir(). Tests pass their temp
  // home, which is not under the real one.
  home?: string
  // What only the caller knows to be secret: the web interface has the token
  // of its page, which is in no file.
  secrets?: string[]
}

export interface BuildReportOptions extends RedactOptions {
  provider: Report['provider']
  batchSize?: number
  parallel?: number
  contact?: string
}

function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

type LogLine = { t?: unknown; kind?: unknown; pid?: unknown }

function parseLines(text: string): LogLine[] {
  const out: LogLine[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const value: unknown = JSON.parse(line)
      if (value && typeof value === 'object') out.push(value as LogLine)
    } catch {
      // A torn last line from a process killed mid-write: the rest still reads.
    }
  }
  return out
}

// Each local day the window touches, since the MCP log is one file per local
// day. Stepped by calendar date rather than by 24 hours, so a daylight-saving
// change inside a long run neither skips a day nor reads one twice.
function mcpFilesBetween(from: number, to: number): string[] {
  const files: string[] = []
  const day = new Date(from)
  day.setHours(0, 0, 0, 0)
  while (day.getTime() <= to) {
    files.push(mcpLogPath(day.getTime()))
    day.setDate(day.getDate() + 1)
  }
  return files
}

// The MCP server cannot know which run called it, so its lines are joined to a
// run here. The time window alone would hand a run every other run's lookups
// from the same hours, a parallel batch's sibling included, so when the run
// log names the agents it spawned, a line must also come from one of them
// (claude starts the server as its own child) or fall inside one of their
// calls (antigravity starts it under its own long-lived process, whose pid
// polyglots never sees). A run log with no agent lines, a rules-only run or
// one that died before its first batch, falls back to the window.
function mcpLinesFor(lines: LogLine[], from: number, to: number): string {
  const spawns = new Map<number, number>()
  const calls: Array<[number, number]> = []
  for (const line of lines) {
    if (typeof line.t !== 'number' || typeof line.pid !== 'number') continue
    if (line.kind === 'agent-spawn') spawns.set(line.pid, line.t)
    if (line.kind === 'agent-exit') {
      const start = spawns.get(line.pid)
      if (start !== undefined) calls.push([start, line.t])
    }
  }
  // A call with no exit line was still going when the log stopped.
  const ended = new Set(calls.map(([start]) => start))
  for (const start of spawns.values()) if (!ended.has(start)) calls.push([start, to])
  const pids = new Set(spawns.keys())

  const kept: string[] = []
  for (const file of mcpFilesBetween(from, to)) {
    for (const raw of readText(file).split('\n')) {
      if (raw.trim() === '') continue
      let line: { t?: unknown; ppid?: unknown }
      try {
        line = JSON.parse(raw) as typeof line
      } catch {
        continue
      }
      const t = line.t
      if (typeof t !== 'number' || t < from || t > to) continue
      if (pids.size > 0 && !(typeof line.ppid === 'number' && pids.has(line.ppid)) && !calls.some(([a, b]) => t >= a && t <= b)) continue
      kept.push(raw)
    }
  }
  return kept.join('\n')
}

// The copies debug mode makes of antigravity's own CLI log (agent/run.ts
// names them <call>.agy-cli-<time>.log). They stay in the local debug folder
// and never go into a report: nobody has yet checked that agy writes no Google
// account email or OAuth token into that log, and the redactor knows only the
// .env values and the home folder, so it would pass either straight through.
// Worth revisiting once a real log has been read line by line; until then a
// report without them costs a maintainer a request for the file, and a report
// with them could cost a contributor their account.
const AGY_CLI_LOG_COPY = /\.agy-cli-[^/\\]*\.log$/

// What is read of the debug files of a whole report. A run of days in debug
// mode leaves hundreds of megabytes, and all of them were read, redacted and
// compressed in one go to end up in a megabyte: 50 MB held the web interface up
// for two seconds, and 600 MB were more than one string can hold. More than
// the endpoint inflates can never be sent, so no more is read.
const DEBUG_READ_MAX = REPORT_INFLATED_LIMIT_BYTES

/** The beginning of a file, with a mark where it was cut: the start of a key before it is masked by that. */
function readStart(path: string, size: number, most: number): string {
  if (size <= most) return readText(path)
  try {
    const fd = openSync(path, 'r')
    try {
      const bytes = Buffer.alloc(most)
      // A cut can fall inside a letter, which is then no letter any more.
      return `${bytes.toString('utf8', 0, readSync(fd, bytes, 0, most, 0)).replace(/\ufffd$/, '')}${CUT_MARK}`
    } finally {
      closeSync(fd)
    }
  } catch {
    return ''
  }
}

const BATCH_FILE = /^batch-(\d+)-/

/**
 * The debug files of a run, as far as `left` goes. The batches that were given
 * up come first, then the newest, since what went wrong is at the end of most
 * runs. What there is no room for keeps its name with nothing under it, and is
 * in `cut`, as what encodeReport shortens.
 */
function readDebug(dir: string, failed: ReadonlySet<number>, budget: { left: number }): { files: Array<{ name: string; text: string }>; cut: string[] } {
  let names: string[]
  try {
    names = readdirSync(dir).sort()
  } catch {
    return { files: [], cut: [] }
  }
  const found: Array<{ name: string; size: number; at: number; hasFailed: boolean }> = []
  for (const name of names) {
    if (AGY_CLI_LOG_COPY.test(name)) continue
    try {
      const stat = statSync(join(dir, name))
      if (stat.isFile()) found.push({ name, size: stat.size, at: stat.mtimeMs, hasFailed: failed.has(Number(BATCH_FILE.exec(name)?.[1] ?? NaN)) })
    } catch {
      continue
    }
  }
  const texts = new Map<string, string>()
  const cut: string[] = []
  for (const { name, size } of [...found].sort((a, b) => Number(b.hasFailed) - Number(a.hasFailed) || b.at - a.at)) {
    const most = Math.min(size, budget.left)
    if (most < size) cut.push(name)
    texts.set(name, most > 0 ? readStart(join(dir, name), size, most) : '')
    budget.left -= most
  }
  return { files: found.map(({ name }) => ({ name, text: texts.get(name)! })), cut }
}

/** The run log. One that is far over what can be sent is said to be, before it is read: it can be more than a string holds, and is never cut. */
function readLog(path: string): string {
  const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0
  if (size > 2 * REPORT_INFLATED_LIMIT_BYTES) throw new ReportTooLarge({ sent: 0, raw: size })
  return readText(path)
}

// Every value in .env, under any key, the two keys polyglots reads from the
// environment, since a key set only in the shell is just as quotable in a
// prompt, and what else there is a secret by its name (secret-forms.ts). The values are redacted, not the lines dropped: a prompt that
// quotes a key is a report worth reading for everything else in it. config.json
// is never opened; nothing from it belongs in a report.
//
// A key polyglots reads is redacted from KNOWN_MIN_LENGTH up, any other key
// only from OTHER_MIN_LENGTH up. A hand-added X=1 replaced every 1 in every
// timestamp and count, which makes a report unreadable to protect a value
// nobody would call a secret; eight characters is short for any token and
// long enough to be rare in ordinary text. A key polyglots reads used to be
// redacted whatever its length, as a mistyped key still worth hiding, but a
// DEEPL_API_KEY of "1" or "." did the same damage to every version and count,
// and turned the polyglots version itself into one the endpoint refuses. No
// real DeepL or OpenAI key is under six characters, so what is shorter is a
// typo with nothing to hide.
const KNOWN_MIN_LENGTH = 6
const OTHER_MIN_LENGTH = 8

function secretValues(): string[] {
  const values = new Set<string>()
  const known = new Set<string>(SECRET_KEYS)
  const path = secretsFile()
  if (existsSync(path)) {
    for (const [key, value] of Object.entries(parseDotenv(readText(path)))) {
      if (value.length >= (known.has(key) ? KNOWN_MIN_LENGTH : OTHER_MIN_LENGTH)) values.add(value)
    }
  }
  for (const key of SECRET_KEYS) {
    const value = process.env[key]
    if (value && value.length >= KNOWN_MIN_LENGTH) values.add(value)
  }
  for (const value of environmentSecrets(process.env)) values.add(value)
  for (const form of serveSecretForms()) values.add(form)
  return [...values]
}

// What a polyglots command proves itself with to the web interface
// (src/serve/session.ts). Nothing writes it anywhere, and it is 32 raw bytes
// that no log could hold as they are. But a report is the one thing that
// leaves the computer, so each way in which the bytes can be written as text
// is looked for, should a later message or an agent that reads files do it.
function serveSecretForms(): string[] {
  let secret: Buffer
  try {
    secret = readFileSync(serveSecretFile())
  } catch {
    // The web interface was never started.
    return []
  }
  return secret.length < OTHER_MIN_LENGTH ? [] : [secret.toString('hex'), secret.toString('base64'), secret.toString('base64url')]
}

// The address that signs a page in holds a code that is good once and for a
// minute. The server keeps no more of it than a hash, so it is found by its
// place and not by its value.
const CODE_IN_ADDRESS = /([?&]code=)[\w-]{16,}/g

// The home folder as the system resolves it, when that is another path. The
// web interface knows every file by its real path, and where /home/x is a link
// to /data/people/x, only that one stands in the run's record: the name went
// out in the clear, since os.homedir() gives the link.
function realHome(): string | undefined {
  try {
    return realpathSync.native(homedir())
  } catch {
    return undefined
  }
}

// Applied to every string in the report as the text it is, not to the
// report's own JSON text: on Windows the home folder's backslashes are
// doubled in JSON, and a secret holding a quote is escaped, so a replace over
// a serialised form would miss both. Some strings are JSON text themselves,
// an agent's envelope in a debug file or a run log field, and a torn run log
// line, which cannot be decoded and so is matched as it stands; for those the
// home pattern takes any run of backslashes, and a key's escaped form is one
// more literal (see wholeKeyForms). Neither reads an escape: a backslash is
// only ever a character to match.
//
// The run log and the MCP lines are JSON text, one value per line, and they
// are decoded line by line, redacted value by value and written back (see
// jsonLines). Four rounds matched them as JSON text instead, with patterns
// that counted backslashes to tell an escape from the text, and each round's
// fix opened the next edge: a key matched from inside \n broke a line, then
// a lookbehind that refused a match after a word character read the n of
// \n as one, and a Windows home at the start of every line went out. Decoded,
// a value has no escapes left, and one plain matcher serves the whole report.
//
// Error text is cut to a length where it is written, long before a report is
// built: agent stderr and stdout at 500 characters, a provider's or local
// model's answer at 200, agy's check detail at 128. A key that ran across such
// a cut reaches the report as its first part only, which is not the text the
// whole-key match looks for, so its start went out in the clear. Redacting
// at each cut site was the alternative; it is a dozen places in six modules,
// and the next cut written would not know to do it.
//
// So a key's prefix is masked too, where a cut leaves one. Every cut goes
// through excerpt (logs/excerpt.ts), which ends it in CUT_MARK, wherever the
// cut sits in the line: a failure's "stderr: <cut>; stdout: <cut>" puts the
// first one in the middle. Right before the mark, PREFIX_BEFORE_CUT characters
// are enough, since ordinary text that ends in a key's first four characters
// exactly where a cut was made is rare, and a DeepL key's first characters
// are its UUID; seven of them went out when the minimum was eight everywhere.
// The end of a string counts too, for a cut made some other way, and so does a
// quote, for a cut inside JSON text that an agent printed. Text ends there for
// every other reason as well, so there it takes PREFIX_AT_END. Nowhere else:
// eight characters of a key in the middle of ordinary text are a coincidence
// far more often than a leak.
const PREFIX_BEFORE_CUT = 4
const PREFIX_AT_END = 8

// What the whole-key match looks for, beside each key itself.
//
// Its JSON-escaped form, when that differs: a key holding a quote or a
// backslash is escaped in an agent's JSON envelope, and the envelope reaches
// the report as JSON text, in a debug file or as a decoded run log field. It
// is matched as a literal, like the key, with no escape rules: a match is a
// run of characters, and the backslashes in it are characters too.
//
// And the key without its first one, two or three characters, while eight
// or more are left, as long as a key prefix at the end of a string has to
// be. That is what remains of a key when something upstream decoded its
// start as an escape (an n after a backslash read as \n) or a cut kept the
// end of a text. Polyglots writes neither, but a model or an agent can.
const SUFFIX_DROP_MAX = 3

function wholeKeyForms(secrets: string[]): string[] {
  const forms: string[] = []
  for (const secret of secrets) {
    forms.push(secret)
    const escaped = JSON.stringify(secret).slice(1, -1)
    if (escaped !== secret) forms.push(escaped)
    for (let k = 1; k <= SUFFIX_DROP_MAX && secret.length - k >= PREFIX_AT_END; k++) forms.push(secret.slice(k))
  }
  return forms
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Longest first, so the whole of a match is replaced rather than its start,
// and a value that contains another is replaced before the one it contains.
const alternatives = (forms: Iterable<string>): string =>
  [...new Set(forms)]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|')

// The prefix mask is a scan, not a pattern. As one regex of every prefix,
// a value that repeats itself, the placeholder xxxxxxxxxxxxxxxx in a .env,
// made each alternative match almost to its end at every position before
// the lookahead refused it: 200 identical characters took five seconds on
// five megabytes, 40 took more than one.
//
// It is one Aho-Corasick automaton over every key, so each character of text
// costs one step however many keys there are and whatever their shape. A KMP
// automaton per key did the same for one key, but read the text once for
// each, and keys that share their first characters (every OpenAI project key
// starts sk-proj-) all found their start in the text and all took the pass:
// ten of them took 1.6 seconds on five megabytes.
//
// The automaton's state is the longest suffix of the text read so far that
// is a prefix of some key. The prefix to mask is the longest proper prefix of
// a key ending there, and every shorter one lies inside it, so one length per
// state is enough: the state's own depth when it is a proper prefix of some
// key, which is when it has a child, and otherwise, at a whole key, which the
// whole-key match covers, the same length for its failure state. Stepping on
// from a whole key through its failure state is what lets a key that overlaps
// itself end a prefix inside the next repeat.
//
// Exported for its tests, which hold it to a brute-force definition.
export function prefixRanges(secrets: string[]): ((text: string, add: (start: number, end: number) => void) => void) | undefined {
  const keys = [...new Set(secrets)].filter((secret) => secret.length > PREFIX_BEFORE_CUT)
  if (keys.length === 0) return undefined
  const children: Array<Map<number, number>> = [new Map()]
  const depth: number[] = [0]
  for (const key of keys) {
    let node = 0
    for (let i = 0; i < key.length; i++) {
      const c = key.charCodeAt(i)
      let next = children[node]!.get(c)
      if (next === undefined) {
        next = children.length
        children.push(new Map())
        depth.push(i + 1)
        children[node]!.set(c, next)
      }
      node = next
    }
  }
  // Breadth first, so a node's failure state, being shallower, is done first.
  const fail = new Int32Array(children.length)
  const masked = new Int32Array(children.length)
  const queue = [...children[0]!.values()]
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head]!
    masked[node] = children[node]!.size > 0 ? depth[node]! : masked[fail[node]!]!
    for (const [c, child] of children[node]!) {
      let f = fail[node]!
      while (f > 0 && !children[f]!.has(c)) f = fail[f]!
      const target = children[f]!.get(c)
      fail[child] = target !== undefined && target !== child ? target : 0
      queue.push(child)
    }
  }
  const step = (state: number, c: number): number => {
    for (;;) {
      const next = children[state]!.get(c)
      if (next !== undefined) return next
      if (state === 0) return 0
      state = fail[state]!
    }
  }
  const heads = [...new Set(keys.map((key) => key.slice(0, PREFIX_BEFORE_CUT)))]
  const longest = Math.max(...keys.map((key) => key.length))
  const minAt = (text: string, end: number): number =>
    end === text.length ? PREFIX_AT_END : text[end] === CUT_MARK ? PREFIX_BEFORE_CUT : text[end] === '"' ? PREFIX_AT_END : Infinity
  return (text, add) => {
    // A key whose first characters are nowhere in the text has no prefix to
    // mask in it, and in most text that is every key.
    if (!heads.some((head) => text.includes(head))) return
    // The places a prefix may end: before each cut mark and quote, and at the
    // end. Where there are few, a window of the longest key's length before
    // each is read, which holds any prefix ending there; where there are many
    // (a JSON envelope is mostly quotes), one pass over the whole text is
    // cheaper. Both are linear in the text.
    const places: number[] = []
    const budget = text.length / longest
    for (const sign of [CUT_MARK, '"']) {
      for (let at = text.indexOf(sign); at !== -1 && places.length <= budget; at = text.indexOf(sign, at + 1)) places.push(at)
    }
    places.push(text.length)
    if (places.length <= budget + 1) {
      for (const end of places) {
        let state = 0
        for (let i = Math.max(0, end - longest); i < end; i++) state = step(state, text.charCodeAt(i))
        const length = masked[state]!
        if (length >= minAt(text, end)) add(end - length, end)
      }
    } else {
      for (let i = 0, state = 0; i < text.length; i++) {
        state = step(state, text.charCodeAt(i))
        const length = masked[state]!
        if (length >= PREFIX_BEFORE_CUT && length >= minAt(text, i + 1)) add(i + 1 - length, i + 1)
      }
    }
  }
}

// Every key, whole or cut, is found on the same text and masked in one go.
// The whole-key replace used to run first, and where one .env value starts
// another (two folder paths, a token and the same token with a suffix), it
// wrote [redacted] over the shorter one inside a cut of the longer one; the
// prefix scan then no longer saw the longer one's start, and the rest of the
// cut went out.
//
// The matches overlap and do not come in order: the scan reads one key after
// another, and its window path takes the cut marks before the quotes. Each
// is kept as the furthest end for its start, one slot per position, and read
// back from the left: an overlap extends the mask before it, and a match
// that starts where the last one ended is a second [redacted]. That is the
// merge a sorted list of ranges gives, without the list or the sort, which
// cost half the time on text with a million cuts.
//
// Exported for its tests, which hold it to a sorted merge of brute-force
// ranges.
export function keyMasker(secrets: string[]): ((text: string) => string) | undefined {
  // An empty alternative would match the empty string at every position and
  // never move the exec loop on. secretValues never passes one.
  secrets = secrets.filter((secret) => secret !== '')
  if (secrets.length === 0) return undefined
  // Encoded, a secret has no start or end of its own to lose, so these are
  // looked for as they are, without the shorter forms of wholeKeyForms.
  const encoded = encodedForms(secrets)
  // The escaped forms too: a key holding a quote, cut in an agent's JSON
  // envelope, leaves the start of its escaped form, not of the key.
  const whole = new RegExp(alternatives([...wholeKeyForms(secrets), ...encoded]), 'g')
  const prefixes = prefixRanges(secrets.flatMap((secret) => [secret, JSON.stringify(secret).slice(1, -1)]))
  return (text) => {
    let furthest: Int32Array | undefined
    const add = (start: number, end: number): void => {
      furthest ??= new Int32Array(text.length)
      if (end > furthest[start]!) furthest[start] = end
    }
    // exec over the one regex, not matchAll, which clones it on every call:
    // a run log of tiny lines is hundreds of thousands of strings, and the
    // clones tripled its time. Each search starts again one character after
    // the last match began, not where it ended: where the end of one key is
    // the start of another, written joined, the second starts inside the
    // first, and a search from the first one's end sent the second one's
    // tail. Matches are rare, so the searches they add cost nothing.
    whole.lastIndex = 0
    for (let match = whole.exec(text); match !== null; match = whole.exec(text)) {
      add(match.index, match.index + match[0].length)
      whole.lastIndex = match.index + 1
    }
    // Once more without the line breaks, for a key that a terminal or a mail
    // has folded: neither half is the key, and only the first ends in nothing.
    const folded = withoutBreaks(text)
    if (folded !== undefined) {
      whole.lastIndex = 0
      for (let match = whole.exec(folded.joined); match !== null; match = whole.exec(folded.joined)) {
        add(folded.at(match.index), folded.at(match.index + match[0].length - 1) + 1)
        whole.lastIndex = match.index + 1
      }
    }
    prefixes?.(text, add)
    if (furthest === undefined) return text
    let out = ''
    let at = 0
    for (let start = 0; start < text.length; start++) {
      const end = furthest[start]!
      if (end <= at) continue
      out += start >= at ? `${text.slice(at, start)}[redacted]` : ''
      at = end
    }
    return out + text.slice(at)
  }
}

// A Windows home reaches a report in more shapes than its own: with forward
// slashes (Node and agents print C:/Users/x), in a file URL, with the drive or
// the folder in another case (the file system does not care, so neither do
// the tools that print it), escaped in an agent's JSON envelope inside a
// debug file or a run log field, where each backslash is two or four, under
// the roots Git Bash, Cygwin and WSL give a drive (/c/Users/x,
// /cygdrive/c/Users/x, /mnt/c/Users/x), and with a folder in its 8.3 short
// name. A literal match per shape would need a list that is never complete;
// one pattern per home, any run of backslashes or a slash between its
// folders, ignoring case, covers them all. A POSIX home has one shape and
// keeps the literal match, since its case is significant.
//
// The pattern has no lookbehind. A home starts wherever its drive does: after
// a word, after an ANSI colour code's m, after \\?\, at the start of a line.
// Refusing some of those starts was what kept a match from beginning inside a
// JSON escape, and the JSON text is decoded before it is matched now, so there
// is no escape left to begin inside.
const WINDOWS_HOME = /^[A-Za-z]:[\\/]/
const SEPARATOR = '(?:\\\\+|/)'

function windowsHomePattern(homes: string[]): RegExp | undefined {
  if (homes.length === 0) return undefined
  const one = (h: string): string => {
    const [drive, ...folders] = h.split(/[\\/]+/).filter((part) => part !== '')
    const letter = escapeRegExp(drive!.slice(0, 1))
    // A drive root as a home would make every /c in any path one; no real
    // home is that, so the Unix-style roots are for a home with a folder.
    const root = folders.length === 0 ? `${letter}:` : `(?:${letter}:|/(?:cygdrive/|mnt/)?${letter})`
    return [root, ...folders.map(folder)].join(SEPARATOR)
  }
  return new RegExp(`(?:${[...homes].sort((a, b) => b.length - a.length).map(one).join('|')})${HOME_END}`, 'giu')
}

// A folder whose name is not itself a valid 8.3 name also has a short one,
// and %TEMP% is often printed with it: C:\Users\ZEYNEP~1\AppData\Local\Temp
// for a user zeynep.kaya, six characters of the name the redaction exists to
// hide. Windows builds it from the name without spaces or dots, the base cut
// to six, a tilde and a digit, and the first three characters of the
// extension. Only the first nine of a name's short forms take that shape;
// past them Windows hashes, and nothing of the name is left to find.
const SHORT_NAME_INVALID = /[ .+,;=[\]]/

function folder(name: string): string {
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot + 1) : ''
  const literal = escapeRegExp(name)
  if (base.length <= 8 && ext.length <= 3 && !SHORT_NAME_INVALID.test(base) && !SHORT_NAME_INVALID.test(ext)) return literal
  const clean = (s: string): string => s.replace(/[ .]/g, '').replace(/[+,;=[\]]/g, '_')
  const shortBase = clean(base).slice(0, 6)
  if (shortBase === '') return literal
  const shortExt = clean(ext).slice(0, 3)
  return `(?:${literal}|${escapeRegExp(shortBase)}~\\d${shortExt === '' ? '' : `(?:\\.${escapeRegExp(shortExt)})?`})`
}

// A home is a folder, so a match must end where its name does: C:\Users\x is
// not the start of C:\Users\xavier, and a plain replace wrote ~avier there, a
// path that points nowhere and still names most of another user. The name
// ends at anything that cannot continue it: a separator, the end, a quote, a
// space. A full stop ends it too, since "saved in C:\Users\x." is far more
// common than a sibling folder named x.old, and the cost of the rarer one is
// a path written as ~.old, not a name sent. Both the Windows and the POSIX
// forms use it.
const HOME_END = '(?![\\p{L}\\p{N}_-])'

function posixHomePattern(homes: string[]): RegExp | undefined {
  if (homes.length === 0) return undefined
  return new RegExp(`(?:${alternatives(homes.flatMap(homeForms))})${HOME_END}`, 'gu')
}

// A name with an accent is written in one of two ways that look the same: macOS
// gives some paths with the accent apart (NFD), and everybody types it whole
// (NFC). A shell escapes a space, and an address everything that is not ASCII.
function homeForms(home: string): string[] {
  const spelled = [...new Set([home, home.normalize('NFC'), home.normalize('NFD')])]
  const inAddresses = spelled.flatMap((h) => {
    try {
      return [encodeURI(h), encodeURIComponent(h)]
    } catch {
      return []
    }
  })
  return [...spelled, ...spelled.map((h) => h.replaceAll(' ', '\\ ')), ...inAddresses, ...inAddresses.map((h) => h.replace(/%[0-9A-F]{2}/g, (escape) => escape.toLowerCase()))]
}

// Claude Code names the folder of a project by its path with a hyphen for all
// that is no letter or digit, -Users-zeynep-kaya-Sites-shop, and prints it. The
// hyphen that follows is the next folder's, so HOME_END would not do. Only for
// a home of two folders: that of root would take the end off "non-root".
function homeSlugPattern(homes: string[]): RegExp | undefined {
  const slugs = homes.filter((h) => h.split(/[\\/]+/).filter((part) => part !== '').length > 1).flatMap((h) => [h, h.normalize('NFC'), h.normalize('NFD')]).flatMap((h) => [h.replace(/[^\p{L}\p{N}\p{M}]/gu, '-'), h.replace(/[^A-Za-z0-9]/g, '-')])
  return slugs.length === 0 ? undefined : new RegExp(`(?:${alternatives(slugs)})(?![\\p{L}\\p{N}])`, 'giu')
}

// Somebody else's folder: a colleague on the same computer, or whoever sent the
// file whose path is quoted. What is behind the name stays, as it does after ~.
// /home/ is a part of many addresses too, so there it has to begin the path.
// Shared and Public are nobody's. A word in its place and no brackets: what goes
// to the page is cut to the name of the file after this, by a pattern for paths
// that ends at a bracket.
const NAME_CHARACTER = '[^/\\\\\\s"\'`<>|:*?,;()\\[\\]{}…]'
const USER_NAME = `(?!(?:Shared|Public|Default|someone)(?:[/\\\\\\s"\']|$))${NAME_CHARACTER}+(?:(?:\\\\)? ${NAME_CHARACTER}+){0,3}(?=[/\\\\])`
const USER_NAME_AT_END = `(?!(?:Shared|Public|Default|someone)(?:[/\\\\\\s"\']|$))${NAME_CHARACTER}+`
const ANOTHER_HOME = new RegExp(
  `(/Users/|(?:(?<![\\p{L}\\p{N}.~_%-])|(?<=\\u001b\\[[\\d;]{0,12}m)|(?<=/(?:mnt|export|data|usr)))/home/|(?:[A-Za-z]:|/[A-Za-z])${SEPARATOR}[Uu]sers${SEPARATOR})(?:${USER_NAME}|${USER_NAME_AT_END})`,
  'gu',
)

interface Redactor {
  // Every string in a value, read as the text it is. Object keys are left
  // alone: the report's own fields and the run row's columns are names
  // polyglots chose, and a .env value that happens to be one, "parallel" or
  // "provider", would rename a field the endpoint checks.
  plain: (value: unknown) => unknown
  // A JSONL text, the run log or the MCP lines, redacted line by line.
  jsonLines: (text: string) => string
}

function redactor({ home, secrets: given = [] }: RedactOptions = {}): Redactor {
  const secrets = [...secretValues(), ...given]
  const keys = keyMasker(secrets)
  const allHomes = [...new Set([homedir(), realHome(), home].filter((h): h is string => typeof h === 'string' && h.length > 0))]
  const posixHomes = posixHomePattern(allHomes.filter((h) => !WINDOWS_HOME.test(h)))
  const windowsHomes = windowsHomePattern(allHomes.filter((h) => WINDOWS_HOME.test(h)))
  const slugs = homeSlugPattern(allHomes)
  const plainWords = plainWordMasker(process.env)
  const text = (s: string): string => {
    // The known ones first: a shape that took a part of one would leave the
    // rest of it, which is then not what is looked for.
    let out = maskKeyShapes((keys ? keys(s) : s).replace(CODE_IN_ADDRESS, '$1[redacted]'))
    if (plainWords) out = plainWords(out)
    if (windowsHomes) out = out.replace(windowsHomes, '~')
    if (posixHomes) out = out.replace(posixHomes, '~')
    if (slugs) out = out.replace(slugs, '~')
    return out.replace(ANOTHER_HOME, '$1someone')
  }
  const walk = (value: unknown, renameKeys: boolean): unknown => {
    if (typeof value === 'string') return text(value)
    if (Array.isArray(value)) return value.map((v) => walk(v, renameKeys))
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [renameKeys ? text(k) : k, walk(v, renameKeys)]))
    }
    return value
  }
  // Each line is decoded, redacted and encoded again, so a key or a home is
  // matched in the text the line holds rather than in its escapes, and every
  // line that parsed still parses. A line's keys are redacted too: an MCP
  // line logs a tool's arguments as the agent named them, and a name is as
  // quotable as a value. The line written back is JSON.stringify's, not the
  // bytes on disk: key order is kept, and only whitespace polyglots never
  // writes is lost. A line that does not parse, a torn last line from a
  // process killed mid-write, is redacted as plain text, and so is one that
  // parses but nests too deep for walk's recursion: a RangeError there ended
  // buildReport, and no report was built over one line.
  const jsonLines = (lines: string): string =>
    lines
      .split('\n')
      .map((line) => {
        if (line.trim() === '') return line
        try {
          return JSON.stringify(walk(JSON.parse(line), true))
        } catch {
          return text(line)
        }
      })
      .join('\n')
  return { plain: (value) => walk(value, false), jsonLines }
}

/**
 * The same redaction for a text that goes elsewhere than into a report: the
 * page of the web interface has the words of a run that failed
 * (src/serve/page-text.ts). For one text or a few, as the keys are read here.
 */
export function textRedactor(): (text: string) => string {
  const { plain } = redactor(undefined)
  const keys = textKeyMasker()
  return (text) => keys(plain(text) as string)
}

/**
 * Its keys alone, for a text whose path is to stay. Beside what a report looks
 * for, each key is found in another case, and one that is a UUID, as DeepL's
 * are, without its dashes and its ending. A report has megabytes of logs in it,
 * and this is one more pass over each.
 */
export function textKeyMasker(): (text: string) => string {
  const secrets = secretValues()
  const exact = keyMasker(secrets)
  const forms = secrets.filter((secret) => secret.length >= OTHER_MIN_LENGTH).flatMap((secret) => {
    const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i.exec(secret)?.[0]
    return uuid === undefined ? [secret] : [secret, uuid, secret.replaceAll('-', ''), uuid.replaceAll('-', '')]
  })
  const loose = forms.length === 0 ? undefined : new RegExp(alternatives(forms), 'gi')
  return (text) => {
    const out = exact ? exact(text) : text
    return loose ? out.replace(loose, '[redacted]') : out
  }
}

export function buildReport(jobs: Database.Database, runIds: number[], opts: BuildReportOptions): Report {
  const runs: Report['runs'] = []
  const cut: string[] = []
  const budget = { left: DEBUG_READ_MAX }
  for (const runId of runIds) {
    const row = getRun(jobs, runId)
    if (!row) continue
    const stem = runLogStem(row.startedAt, runId)
    const log = readLog(join(logsDir(), `${stem}.jsonl`))
    const failures = batchFailures(jobs, runId)
    const debug = readDebug(join(logsDir(), stem), new Set(failures.filter(({ final }) => final).map(({ batch }) => batch)), budget)
    cut.push(...debug.cut.map((name) => `${stem}/${name}`))
    const lines = parseLines(log)
    // The window closes at the last line the run wrote, not at finished_at: a
    // run that threw or was killed has no finish time, and its last line is
    // the nearest thing to when it stopped.
    const last = lines.reduce((max, l) => (typeof l.t === 'number' && l.t > max ? l.t : max), row.startedAt)
    const to = lines.length > 0 ? last : (row.finishedAt ?? Date.now())
    runs.push({
      row,
      failures,
      log,
      mcp: mcpLinesFor(lines, row.startedAt, to),
      debug: debug.files,
    })
  }
  // Made one line first, and cut to its length after the redaction: what
  // oneLine takes out of the middle of a key would hide it from the redactor.
  const { name, version, model } = opts.provider
  const said = (text: string | undefined): string | undefined => (text === undefined ? undefined : oneLine(text))
  const [oneVersion, oneModel, oneContact] = [said(version), said(model), said(opts.contact)]
  const report: Report = {
    schema: 1,
    polyglots: VERSION,
    node: process.version,
    platform: process.platform,
    provider: { name, ...(oneVersion === undefined ? {} : { version: oneVersion }), ...(oneModel === undefined ? {} : { model: oneModel }) },
    ...(opts.batchSize === undefined ? {} : { batchSize: opts.batchSize }),
    ...(opts.parallel === undefined ? {} : { parallel: opts.parallel }),
    runs,
    ...(oneContact === undefined ? {} : { contact: oneContact }),
    ...(cut.length === 0 ? {} : { cut }),
  }
  const redact = redactor(opts)
  const redacted: Report = {
    ...(redact.plain({ ...report, runs: [] }) as Report),
    runs: report.runs.map((run) => ({
      row: redact.plain(run.row),
      failures: redact.plain(run.failures) as unknown[],
      log: redact.jsonLines(run.log),
      mcp: redact.jsonLines(run.mcp),
      debug: redact.plain(run.debug) as Report['runs'][number]['debug'],
    })),
  }
  // Put back as polyglots wrote them. These are its own values, never a
  // secret, and the endpoint checks each one as written: a key that happens
  // to occur in the version, the Node version or the provider's name would
  // otherwise make the endpoint refuse the report, or mislabel it.
  return fitFields({
    ...redacted,
    schema: report.schema,
    polyglots: report.polyglots,
    node: report.node,
    platform: report.platform,
    provider: { ...redacted.provider, name: report.provider.name },
  })
}

// What the endpoint takes (polyglots-admin's validate.js): the contact line
// up to 200 characters, the provider's model and version up to 128 (its
// MAX_DETAIL), each one line with no control character.
export const CONTACT_MAX = 200
// The bidirectional controls, the characters without a width, and the tags.
const UNSEEN = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e01ef}]/gu
const DETAIL_MAX = 128

/**
 * Free text made into what the endpoint accepts: one line, no control
 * characters, at most `max` long, and none when nothing is left. The endpoint
 * refuses the whole report over one field it cannot take, and only after the
 * upload, so a pasted tab in the contact line or a colour code in a
 * --version line would cost the report itself. A control character becomes a
 * space rather than nothing, so "slack:<tab>emre" stays two words. What cannot
 * be seen, or turns the direction of what follows it, goes without a trace: a
 * sentence of the endpoint could read as another one with it.
 */
export function oneLine(text: string, max = Infinity): string | undefined {
  const line = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(UNSEEN, '').trim().slice(0, max).trimEnd()
  return line === '' ? undefined : line
}

/**
 * The same report with another contact line, which is redacted and cut as
 * buildReport does it. For a person who has looked at a report and then types
 * the line: built anew, what goes out could be something else than what they
 * have read, as the logs are read again.
 */
export function withContact(report: Report, contact: string | undefined, opts: RedactOptions = {}): Report {
  const { contact: _, ...rest } = report
  const line = contact === undefined ? undefined : oneLine(contact)
  return line === undefined ? rest : fitFields({ ...rest, contact: redactor(opts).plain(line) as string })
}

// Cut after redaction, never before. The redactor writes [redacted], ten
// characters, for a key polyglots reads from six characters up, so a short
// key makes a value longer than it was, and a field cut to the limit first
// went out over it. And a key that ran across the limit was cut in half, and
// the half left was no longer the text the redactor looks for, so it went
// out in the clear.
function fitFields(report: Report): Report {
  const { name, version, model } = report.provider
  const fitVersion = version === undefined ? undefined : oneLine(version, DETAIL_MAX)
  const fitModel = model === undefined ? undefined : oneLine(model, DETAIL_MAX)
  const { contact, ...rest } = report
  const fitContact = contact === undefined ? undefined : oneLine(contact, CONTACT_MAX)
  return {
    ...rest,
    provider: { name, ...(fitVersion === undefined ? {} : { version: fitVersion }), ...(fitModel === undefined ? {} : { model: fitModel }) },
    ...(fitContact === undefined ? {} : { contact: fitContact }),
  }
}

// Debug files are the only part cut. The run log, the failures and the MCP
// lines are what a report is for and are small without debug mode; a report
// they alone push over the limit is refused rather than sent without them.
// The largest text is halved each time, keeping its start, rather than
// dropped: the head of a prompt or an agent's output says what the call was,
// and the next halving takes the next largest, so the cut spreads over the big
// files instead of erasing one. Under a kilobyte a halving saves too little to
// be worth counting, so it goes to nothing.
//
// Compression is what costs, and gzipSync blocks the event loop while it runs.
// Compressing after every halving took hundreds of rounds on a long debug run,
// half a minute to two minutes with the TUI frozen. So each round estimates how
// many raw bytes must go, from the ratio the last compression gave, halves as
// many files as that takes measured by their raw JSON size, and only then
// compresses again to check. The aim sits a little under the limit, because
// the debug text being cut can compress worse than the report as a whole; a
// round that still misses runs again with the ratio it just measured. The
// exact gzip check is the only gate, so the estimate can cost a few rounds or a
// slightly deeper cut, never a report over the limit.
const CUT_AIM = 0.95

export function encodeReport(report: Report, compress: (json: string) => Buffer = gzipSync): { body: Buffer; cut: string[] } {
  const draft = structuredClone(report)
  // One that was cut before, and has got another contact line since, still
  // says so.
  const cut: string[] = [...(draft.cut ?? [])]
  delete draft.cut
  const encode = (): { body: Buffer; raw: number } => {
    const json = JSON.stringify(cut.length > 0 ? { ...draft, cut } : draft)
    return { body: compress(json), raw: Buffer.byteLength(json) }
  }
  // Named as summarize() names them, the run's log stem and the file, so the
  // line saying what was cut points at a name `v` showed before the send, and
  // at the folder on disk the file came from. The stem holds the run id, so
  // two runs' debug folders, which hold the same names, stay apart.
  const files = draft.runs.flatMap((run) => {
    const row = run.row as { id: number; startedAt: number }
    const stem = runLogStem(row.startedAt, row.id)
    return run.debug.map((file) => ({ file, name: `${stem}/${file.name}` }))
  })
  const jsonBytes = (s: string): number => Buffer.byteLength(JSON.stringify(s))
  let out = encode()
  while (out.body.length > REPORT_LIMIT_BYTES || out.raw > REPORT_INFLATED_LIMIT_BYTES) {
    const ratio = out.body.length / out.raw
    const aim = CUT_AIM * Math.min(REPORT_INFLATED_LIMIT_BYTES, REPORT_LIMIT_BYTES / ratio)
    // The cut list itself grows the JSON as names join it; a round that
    // estimates nothing to remove still halves one file, so it cannot spin.
    let excess = Math.max(1, out.raw - aim)
    let halved = false
    while (excess > 0) {
      let largest: (typeof files)[number] | undefined
      for (const entry of files) if (entry.file.text.length > 0 && (!largest || entry.file.text.length > largest.file.text.length)) largest = entry
      if (!largest) break
      const { file, name } = largest
      const before = jsonBytes(file.text)
      file.text = file.text.length < 1000 ? '' : file.text.slice(0, Math.floor(file.text.length / 2))
      excess -= before - jsonBytes(file.text)
      if (!cut.includes(name)) {
        cut.push(name)
        excess += jsonBytes(name) + 1
      }
      halved = true
    }
    if (!halved) throw new ReportTooLarge({ sent: out.body.length, raw: out.raw })
    out = encode()
  }
  return { body: out.body, cut }
}

/** What encodeReport has made, read back. */
export const decodeReport = (body: Buffer): Report => JSON.parse(gunzipSync(body).toString('utf8')) as Report

export interface ReportPart {
  name: string
  // Uncompressed, as it stands in the report.
  bytes: number
  // To read. Somebody else's text: a log can quote a catalogue or an agent.
  text: string
}

/**
 * A report in the parts that a person can read, and nothing of it left out:
 * the first has every field that is in none of the others, whatever a later
 * version adds. Each run's log, its row and failures, its MCP lines and each
 * debug file follow, named as they are on disk where they come from a file.
 */
export function reportParts(report: Report): ReportPart[] {
  const bytes = (s: string): number => Buffer.byteLength(s)
  const plain = (name: string, text: string): ReportPart => ({ name, bytes: bytes(text), text })
  // With line breaks to be read, which it is sent without.
  const record = (name: string, value: unknown): ReportPart => ({ name, bytes: bytes(JSON.stringify(value)), text: JSON.stringify(value, null, 2) })
  const { runs, contact, ...rest } = report
  const items = [record('versions and settings', rest)]
  for (const run of runs) {
    const row = run.row as { id: number; startedAt: number }
    const stem = runLogStem(row.startedAt, row.id)
    items.push(plain(`${stem}.jsonl`, run.log))
    items.push(record(`run ${row.id}: run record and ${run.failures.length} batch failure(s)`, { row: run.row, failures: run.failures }))
    items.push(plain(`run ${row.id}: MCP log lines`, run.mcp))
    for (const file of run.debug) items.push(plain(`${stem}/${file.name}`, file.text))
  }
  if (contact !== undefined) items.push(plain('contact line', contact))
  return items
}

// What `v` shows before anything is sent, without the versions, which are in
// every report.
export function summarize(report: Report): Array<{ name: string; bytes: number }> {
  return reportParts(report).slice(1).map(({ name, bytes }) => ({ name, bytes }))
}
