// What the page and the server say to each other: every request and answer of
// the API, so a mismatch fails the typecheck of one of them.
//
// The page imports nothing else from src/serve, and this file imports nothing
// at all. The page is checked with the browser's types, and an import of a
// server module, though erased from the bundle, would bring all of Node's in.

/** The body of every answer that is not a 200. */
export interface Refusal {
  message: string
}

// --- System ---

export type SetupStepName = 'locale' | 'provider' | 'keys' | 'glossary' | 'memory' | 'rules'

export interface SetupInfo {
  // unknown: not found out yet, as while the agents are looked for. A
  // `changed: 'setup'` notice follows when the answer is there.
  steps: Record<SetupStepName, 'done' | 'missing' | 'unknown'>
  done: number
  total: number
}

/** GET /api/system/info */
export interface SystemInfo {
  version: string
  // Absent when there is none to use; problem says why.
  workingFolder?: string
  // Absent until the person has chosen one.
  locale?: string
  reviewer: 'claude' | 'antigravity' | 'codex' | 'local' | 'none'
  setup: SetupInfo
  // What is wrong with the config or the working folder, in words to show.
  problem?: string
}

// --- Signing in ---

/**
 * POST /api/session/request, with { request }: 32 random bytes that the window
 * made, in base64url. A 429 says that too many windows wait already; a tab was
 * opened all the same. With { tab: false } beside it none is opened: for a
 * window that asks again after a 429.
 */
export interface SignInAnswer {
  // Whether a tab that signs in was opened, now or for another window a moment
  // ago: there is one in ten seconds.
  opened: boolean
  // Six digits, which the signed-in page shows too.
  number: string
  // A name that the server makes at each start. See ClaimAnswer.
  server: string
}

/**
 * POST /api/session/claim, with the same { request }. The token once, after
 * the request was allowed, and pending (a 202) until then. 403: it was not
 * allowed. 404: there is no such request, or no more. With { cancel: true }
 * beside it the request is taken back.
 *
 * When server is not the one that the request was made with, the server was
 * started again, and somebody else may have been on the port meanwhile and
 * know the id. The window must drop it, and the number with it. An equal
 * server proves nothing: whoever has asked that server knows its name, and
 * can answer under it.
 */
export type ClaimAnswer = { token: string } | { pending: true; server: string }

/** A window that waits to be signed in. */
export interface SignInRequest {
  // Its name in POST /api/session/requests/:key/allow and /deny. Nothing can
  // be claimed with it.
  key: string
  number: string
  // Which browser it is: words of the server's own, never of the request.
  agent: string
  at: number
}

/** GET /api/session/requests: those nobody has answered, the oldest first. */
export interface SignInRequests {
  requests: SignInRequest[]
}

// --- Files ---

// The largest file that can be sent.
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024

/**
 * A file the server lets the page name. The id is good until the server stops.
 *
 * GET /api/files answers a list of them. POST /api/files?name=<name> takes the
 * bytes as application/octet-stream and answers the one it saved, whose name
 * can differ from the one that was sent. GET /api/files/:id gives the bytes.
 */
export interface FileInfo {
  id: string
  name: string
  size: number
  modifiedAt: number
  // Its name is one that a review gives to what it writes. Not a file to offer
  // for a review: that would review the review.
  isReviewOutput?: true
}

/** POST /api/files/:id/reveal. Not opened: no desktop to open the folder on. */
export interface RevealAnswer {
  opened: boolean
}

// --- Runs ---

export type JobKind = 'review' | 'translate' | 'fetch'
/**
 * done: everything was gone through, also when a stop came in the last batch
 * and found nothing left to stop. stopped: the person ended it, or the run gave
 * up, and something is left. failed: it could not do its work, as with an agent
 * that is signed out; an `error` event has the reason. lost: its process went
 * away without a word.
 *
 * stopping is not always the person's doing. In a batch, a `stopping` event
 * with `cause: 'refused'` says that the agent refused and the batch stops
 * itself, and that job ends as failed.
 */
export type JobState = 'running' | 'paused' | 'stopping' | 'done' | 'stopped' | 'failed' | 'lost'

export interface JobInfo {
  id: string
  kind: JobKind
  title: string
  state: JobState
  startedAt: number
  endedAt?: number
  pid: number
  runIds: number[]
  // What it was started with, to start it with once more: an id can go into a
  // RunRequest. Not what it wrote, which GET /api/runs/:id/files answers. A
  // file that is gone, or is not in the folder for the files any more, is left
  // out, and so is one that an earlier version did not write down.
  files?: Array<Pick<FileInfo, 'id' | 'name'>>
}

export interface JobEvent {
  // The index of the event's line in its file, from 0. So it is the same for
  // every server that reads the file, and a page can ask for what follows.
  seq: number
  // One of src/progress/events.ts, or of the command line's own: job, run,
  // warning, error, exit, and for a batch item-start, item-end and batch-end.
  // In a run over several files each names its `item`.
  event: { type: string; t: number } & Record<string, unknown>
}

/** A run that the terminal app or a command started. It can be seen but not followed or steered. */
export interface ElsewhereRun {
  elsewhere: true
  runId: number
  kind: string
  title: string
  startedAt: number
}

/** GET /api/runs answers a list of these, the newest first. */
export type RunInfo = JobInfo | ElsewhereRun

export interface ReviewRequest {
  kind: 'review'
  fileId: string
  // The rules only.
  noAi?: boolean
  // Ignore the verdicts kept from an earlier review of the file.
  fresh?: boolean
}

export interface TranslateRequest {
  kind: 'translate'
  fileId: string
  // pending: the empty strings and the fuzzy ones, whose text is written over.
  // all: every string of the file.
  mode: 'pending' | 'all'
  // Default: the one of the settings.
  engine?: DraftEngineId
  // Ask for each draft and its review again, instead of taking those of before.
  fresh?: boolean
}

export interface FetchRequest {
  kind: 'fetch'
  // By the ids that the routes under /api/projects gave out.
  projectIds: string[]
  // It decides the work too: what waits is reviewed, what is untranslated is translated.
  get: FetchGet
  // A plugin's readme beside its code. Default: true.
  readme?: boolean
  fresh?: boolean
  // The rules only. For what waits.
  noAi?: boolean
  // For what is untranslated. Default: the one of the settings.
  engine?: DraftEngineId
  // How many projects go side by side, 1 to 8. Default: 1.
  parallel?: number
}

/** POST /api/runs, which answers the JobInfo. */
export type RunRequest = ReviewRequest | TranslateRequest | FetchRequest

/** GET /api/runs/:id?after=<seq> */
export interface RunDetail {
  job: JobInfo
  events: JobEvent[]
  // There are more: ask again after the last of these.
  more: boolean
}

/**
 * POST /api/runs/:id/control, which answers the JobInfo.
 *
 * A stop is obeyed after the batch the run is in, which can take many minutes,
 * and nothing is lost. `end` does not wait: the run ends in a moment, and what
 * that batch has cost so far is lost. It can follow a stop, and nothing can
 * follow it.
 */
export interface ControlRequest {
  word: 'pause' | 'resume' | 'stop' | 'end'
}

/**
 * GET /api/runs/:id/replies: what there is to post back after a fetch, or
 * another run over several files. A 409 while it goes on.
 *
 * One for each project whose review was gone through to its end. A plugin's
 * code and its readme are one, since they answer one request.
 */
export interface RepliesAnswer {
  replies: Array<{
    // For the `unit` of the next route.
    unit: string
    // The projects it is about, as the run names them.
    inputs: string[]
    // What the next route answers for it when nothing else is asked, so that a
    // page with thirty of them asks once.
    answer: ReplyAnswer
  }>
}

/**
 * A 409 for a run over several files when no unit is named, and while there is
 * no result yet. A fetch of one project has one like a review.
 *
 * GET /api/runs/:id/reply?template=<name>&requester=<wp.org name>&unit=<unit>
 *
 * message and reply are the source of a post in the WordPress.org forum: HTML
 * that is not escaped, with text in it from file names, templates and whoever
 * typed the requester. The page must show them as text, with textContent or in
 * a textarea, and never as HTML.
 */
export interface ReplyAnswer {
  // HTML source, see above. What the review did, in a line for the requester. Absent when it repaired nothing.
  message?: string
  // HTML source, see above. The message in the template. Absent for a review that stopped early,
  // which has no verdict to send, and without a template.
  reply?: string
  // The locale's templates, and the one that was used.
  templates: string[]
  template?: string
  // What to check before the reply is posted.
  caution?: string
}

// --- Fetch, and Translate ---

export type FetchGet = 'waiting' | 'untranslated'

/** A project of translate.wordpress.org that a fetch can be given. The id is good until the server stops. */
export interface ProjectInfo {
  id: string
  // As the run names it: "wp-plugins/woocommerce", or "astra" as it was typed.
  path: string
  // unknown: a name alone, which can be a theme or a plugin.
  kind: 'plugin' | 'theme' | 'core' | 'meta' | 'app' | 'unknown'
  name?: string
  // At least so many sites have it.
  installs?: number
}

/**
 * GET /api/projects/search?text=<text>&chosen=<id>,<id>
 *
 * Projects by their name, the best first, without those that are chosen. None
 * for a text that is no search: one under three letters, or an address.
 */
export interface ProjectSearchAnswer {
  projects: ProjectInfo[]
  // The text names a project that is chosen already.
  isListed: boolean
  // The places that did not answer. The rest is there all the same.
  failed: Array<'listed' | 'plugins' | 'themes'>
}

/** POST /api/projects, with { text }: addresses, paths or names, one on each line. Nothing is asked of WordPress.org. */
export interface ProjectsAnswer {
  projects: ProjectInfo[]
  // The lines that name no project.
  unknown: string[]
}

/** POST /api/projects/check, which answers a ProjectWork for each. It takes some seconds for every project. */
export interface CheckRequest {
  projectIds: string[]
  get: FetchGet
  readme?: boolean
}

export interface ProjectWork {
  id: string
  // More than one for a plugin with a readme, and for a release of WordPress with its parts.
  found: Array<{ path: string; state: 'ready' | 'nothing' | 'not-found' | 'unreachable'; count?: number; reason?: string }>
  // What one that is not there may have been meant as.
  suggestions: ProjectInfo[]
}

export type DraftEngineId = 'deepl' | 'openai' | 'local' | 'none'

/** GET /api/draft-engines: what can write the first draft of a translation. No key is ever in it. */
export interface DraftEngines {
  // The one of the settings.
  chosen: DraftEngineId
  engines: Array<{
    id: DraftEngineId
    // What has to be set before it can be used.
    needs?: 'key' | 'model'
    // Which local model it is.
    model?: string
  }>
}

// --- The event stream ---

/**
 * One message of GET /api/events, as the data of a server-sent event.
 *
 * Without parameters the stream has the new events of every job. With
 * ?job=<id>&after=<seq> it has the events of that one job, those after the
 * number first; a page that lost its connection asks with the last number it
 * has seen. The notices come in either case, and say only what to ask for
 * again.
 */
export type StreamMessage = { job: string; seq: number; event: JobEvent['event'] } | { changed: Changed }

export type Changed = 'setup' | 'settings' | 'jobs' | 'session'
