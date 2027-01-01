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
  // The person has gone through the setup to its end once, here or in the
  // terminal app. What is still missing they have seen, so it is no reason to
  // lead them there again: many locales have no rules to fetch at all.
  finished?: true
  // Those of the missing that are fetched just now, or will be next.
  coming?: LocalePart[]
}

/** GET /api/system/info */
export interface SystemInfo {
  version: string
  // Absent when there is none to use; problem says why.
  workingFolder?: string
  // Absent until the person has chosen one.
  locale?: string
  reviewer: 'claude' | 'antigravity' | 'codex' | 'local' | 'none'
  // The model it would use, as its verdicts are recorded under. Absent when it
  // chooses one by itself and does not say which.
  model?: string
  // It goes by a default that is known to be slow, and nobody has chosen that.
  isSlow?: true
  setup: SetupInfo
  // What is wrong with the config or the working folder, in words to show.
  problem?: string
  // It is the config, which POST /api/settings/reset can set right.
  hasBrokenSettings?: true
}

/**
 * GET /api/system/whats-new?seen=<version>: the lines that the terminal app
 * shows once after an update, for every version after the one that this
 * browser has shown them for. Without `seen` it goes by the terminal app's own.
 */
export interface WhatsNewAnswer {
  // The newest version first. Empty when there is nothing to tell.
  news: Array<{ version: string; items: string[] }>
  // What to keep as seen once the news was read, or at once when there is none.
  seen: string
  // The page with the notes of every release.
  releases: string
}

// --- Versions ---

/** GET /api/system/version: the polyglots that answers, and one that is to take its place. */
export interface VersionInfo {
  // To read, as 1.17.0+7.
  version: string
  // Which build of it, as two can have the same number. Absent when it runs from its source.
  built?: number
  installed?: InstalledVersion
}

/**
 * A newer version that is there. It is in the files of this polyglots, or it
 * was started from elsewhere and refused the port because of what goes on
 * here. waitsFor is absent once it could have the port.
 */
export interface InstalledVersion {
  // To read. The same as that of the one that answers when it is a later build of it.
  version: string
  waitsFor?: 'runs' | 'work'
  // It is in the files of this one, so POST /api/system/restart starts it.
  // Another has to be started by the person, the way they did before.
  canRestart?: true
  isStarting?: true
  // The last try ended, and this one goes on.
  hasFailed?: true
}

/** GET /api/system/update: whether there is a newer polyglots to install. */
export interface UpdateAnswer {
  // Absent when there is none, when nobody may ask, and when it is installed.
  latest?: string
  // The page that says how, for the system that a person has.
  page: string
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
 * can differ from the one that was sent. With &for=setup the server removes the
 * copy again when the setup refuses it. GET /api/files/:id gives the bytes.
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

/**
 * GET /api/files/:id/strings: whether the file can be read, and how many
 * strings it has, the header left out. The server reads it for this with the
 * loader of a run. checking: that is not done yet, and the page asks again.
 * held: a run has it now, and it is not read beside that. unchecked: the check
 * did not come to an end, which says nothing of the file. reason: one line,
 * which can quote the file. Not a part of FileInfo, as the server would read
 * every file of the folder for each list of them.
 */
export type FileCheck =
  | { state: 'checking' | 'held' | 'unchecked' }
  | { state: 'ready'; strings: number }
  | { state: 'unreadable'; reason: string }

/** POST /api/files/:id/reveal. Not opened: no desktop to open the folder on. */
export interface RevealAnswer {
  opened: boolean
}

// --- Runs ---

export type JobKind = 'review' | 'translate' | 'fetch'
/**
 * done: everything was gone through, also when a stop came in the last batch
 * and found nothing left to stop. stopped: the person ended it, or a limit of
 * the draft engine did, and something is left. failed: it could not do its work, as with an agent
 * that is signed out; an `error` event has the reason. lost: its process went
 * away without a word.
 *
 * stopping is not always the person's doing. In a batch, a `stopping` event
 * with `cause: 'refused'` says that the agent refused and the batch stops
 * itself, and that job ends as failed, also when the person does not wait for
 * its end. With `cause: 'failed'` a run gave up after several failed batches in
 * a row, which its `message` says. It is failed too, unless the person has
 * stopped it. In a run over several files that is one file, named by `item`,
 * and the others go on.
 */
export type JobState = 'running' | 'paused' | 'stopping' | 'done' | 'stopped' | 'failed' | 'lost'

export interface JobInfo {
  id: string
  kind: JobKind
  title: string
  state: JobState
  startedAt: number
  endedAt?: number
  // Why it failed: the first line of its last error, cut when it is long. Only with the state failed,
  // and not always then: a run can end without a word, and one that ended
  // under an earlier version has none here. Its `error` events have them all.
  reason?: string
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
  // There is none, and the settings can make one: they have the same locale as the run.
  canMakeTemplate?: true
  template?: string
  // What to check before the reply is posted.
  caution?: string
  // The message has no link to the reviewer's translations, or a plugin and its
  // readme lack one of the two: the user name is not in the settings, or nothing
  // says which project the file is from.
  noLink?: 'user' | 'project'
}

// --- The problem report ---

// The longest contact line that is taken. More is refused and not cut.
export const MAX_CONTACT_LENGTH = 200

/**
 * GET /api/runs/:id/report: whether there is something to report to the
 * maintainer of polyglots, and what became of it. The next two routes answer
 * the same, also when somebody else was first: whoever comes second sends
 * nothing, and is told how it stands.
 *
 * POST /api/runs/:id/report/send, with a SendRequest. At most one report goes
 * out for a run, however often this is asked. It answers when the sending has
 * ended, and goes on without the page.
 * POST /api/runs/:id/report/decline
 *
 * message, id and file are text, some of it from the server that takes the
 * reports.
 */
export type ReportStatus =
  // Nothing to report, no question wanted, or the person said no.
  | { state: 'none' | 'declined' }
  // name: the person's on WordPress.org, to be offered for the contact line.
  // files: how many the runs with a problem were over. isDebug: debug mode has
  // kept the texts of one of them. Both are for the words that say what is in it.
  | { state: 'open'; name?: string; files: number; isDebug?: true }
  // unknown: polyglots ended while it was being sent. It can have arrived.
  | { state: 'sending' | 'unknown' }
  // cut: what was shortened or left out to fit into the size limit, by the names of the parts.
  | { state: 'sent'; id: string; cut: string[] }
  // Not sent. file: saved under this name in the folder with the logs.
  | { state: 'kept'; message: string; file: string; cut: string[] }
  // Not sent, and not saved either.
  | { state: 'lost'; message: string; cut: string[] }

/**
 * POST /api/runs/:id/report/preview, which answers a ReportPreview and sends
 * nothing. from: the id of the last one, to change its contact line and
 * nothing else. A 410 when the server does not hold that one any more: it
 * makes another only when it is asked for one without a from, since the logs
 * can say more by then than what the person has read.
 */
export interface PreviewRequest {
  contact?: string
  from?: string
}

/** A report as it would be sent. The server holds it for an hour at most, and what is sent is what it holds. */
export interface ReportPreview {
  id: string
  // Compressed, as it goes out, and the most that can.
  bytes: number
  limit: number
  cut: string[]
  // Their sizes before that.
  parts: Array<{ name: string; bytes: number }>
}

/**
 * GET /api/runs/:id/report/preview/:preview/:part, the part by its index. The
 * text is of logs, catalogues and agents: to be shown as text, never as HTML.
 */
export interface ReportPartText {
  name: string
  text: string
}

export interface SendRequest {
  // The id of the ReportPreview.
  preview: string
}

// POST /api/runs/:id/report/reveal shows the saved file in its folder, and answers a RevealAnswer.

// --- Settings and About ---

export type DraftEngineId = 'deepl' | 'openai' | 'local' | 'none'

/**
 * What the page can change, by the names in the config. PUT /api/settings
 * takes any number of them, saves all or none, and answers the Settings. A
 * value goes through the checks of the command, and is refused with a 400. The
 * locale is not among them: see PUT /api/locale.
 */
export interface SettingValues {
  reviewProvider: SystemInfo['reviewer']
  // The id of a model, from AgentModelsAnswer, or '' to leave it to the agent.
  claudeModel: string
  antigravityModel: string
  codexModel: string
  // One of `efforts`, or '' to leave it to the agent.
  codexEffort: string
  defaultDraftEngine: DraftEngineId
  batchSize: number
  // In days.
  consistencyTtlDays: number
  wporgUsername: string
  usageStats: boolean
  problemReports: 'ask' | 'never'
  updateCheck: boolean
  autoSyncGlossary: boolean
  debug: boolean
  startAtSignIn: boolean
}

export type KeyName = 'DEEPL_API_KEY' | 'OPENAI_API_KEY'

/**
 * Where an API key comes from. environment: it comes from the
 * environment that polyglots was started in, which goes before a saved one.
 * unknown: the file with the keys cannot be read.
 */
export type KeyState = 'saved' | 'environment' | 'missing' | 'unknown'

/** All that is ever said of an API key. */
export interface KeyInfo {
  state: KeyState
  // How it begins and ends, "sk-…a1b2", to tell it from another. Only the
  // beginning for DeepL, and absent for a short one: src/serve/api-key.ts.
  hint?: string
}

/** GET /api/settings */
export interface Settings extends SettingValues {
  efforts: string[]
  keys: Record<KeyName, KeyInfo>
  // The most that the local reviewer takes in one batch, when batchSize is more.
  batchLimit?: number
  // A batch smaller than this costs the chosen reviewer more, and batchSize is.
  batchAdvised?: number
}

/**
 * GET /api/settings/models/:reviewer, for claude, antigravity and codex: the
 * models that can be chosen for it. It asks the agent's own program, which can
 * take 15 seconds, and is kept for an hour.
 */
export interface AgentModelsAnswer {
  // `name` and `description` are the agent's words. For Claude they are the
  // names of kinds, of which the newest model is meant.
  models: Array<{ id: string; name: string; description?: string }>
  // One of them, when there is one that is known to suit reviews.
  recommended?: string
  // The recommended one again, when it is to be chosen for this person before
  // they say anything: they have no model, were never asked for one, and have
  // not reviewed with this AI. Another model would judge all of that anew.
  preselect?: string
  // The one that polyglots names now. It need not be among them any more.
  chosen?: { id: string; name: string }
  // What the agent is set to in its own settings, by the name it has there.
  own?: string
  // Why there are no models. no-answer: the agent is not there, or took too
  // long, or said something else.
  missing?: 'signed-out' | 'no-answer'
}

/**
 * POST /api/settings/reset, with nothing in it: for a config that cannot be
 * read. It gets another name beside itself, and the defaults take its place.
 * Refused while a run goes. readable: there was nothing wrong with it, any
 * more or ever, and nothing was changed.
 */
export type ResetAnswer =
  // copy: the path of the old file. wasLink: it is a symbolic link, to a file
  // that is as it was.
  | { state: 'reset'; copy: string; wasLink?: true }
  | { state: 'readable' }

/** PUT /api/settings/keys/:name, which answers the Settings, as DELETE does. */
export interface KeyRequest {
  value: string
}

/** GET /api/settings/local-model: whether the server for local models has the model of the config. */
export interface LocalModelInfo {
  // none: the config names no model.
  state: 'installed' | 'missing' | 'unreachable' | 'none'
  model?: string
  // Whether it is among the choices: where it works, or is chosen already.
  isOffered: { reviewer: boolean; engine: boolean }
}

/** GET /api/settings/usage */
export interface UsageInfo {
  // do-not-track: turned on, and the environment says not to.
  status: 'on' | 'off' | 'unanswered' | 'do-not-track'
  // What is sent, or would be, as JSON to read.
  payload: string
}

/** GET /api/settings/folder, and what PUT with a FolderRequest and DELETE answer. */
export interface FilesFolder {
  path: string
  // The person has not chosen one.
  isDefault: boolean
}

/** One that GET /api/settings/folders gave out. */
export interface FolderRequest {
  id: string
}

/**
 * GET /api/settings/folders?in=<id>: a folder and those in it, to choose one
 * by. Without `in` it is the person's home folder, and there is no way out of
 * that. As with files, the page names a folder by an id and never by a path.
 */
export interface FolderList {
  id: string
  path: string
  // The one it is in. Absent for the home folder.
  parent?: string
  // There are more in it than the first 500, which are these.
  isCut?: true
  folders: Array<{ id: string; name: string }>
}

/** The names a new template can have. Each has a text to start from. */
export type StarterName = 'approved' | 'declined'

/**
 * GET /api/settings/templates, for the locale of the settings, and what each
 * of these answers:
 *
 * POST /api/settings/templates/:name makes it from its starter text.
 * PUT /api/settings/templates/:name saves its text.
 * POST /api/settings/templates/:name/reset puts the starter text back.
 * DELETE /api/settings/templates/:name?locale=<locale> removes it.
 *
 * Each names the locale that the page showed, and is refused with a 409 when
 * the settings have another by now: the text would go to the wrong team.
 */
export interface TemplateList {
  // Absent, with no templates, while there is no locale.
  locale?: string
  templates: ReplyTemplate[]
  // Those there is none of yet.
  starters: StarterName[]
}

export interface ReplyTemplate {
  name: string
  // HTML source, and to be shown as text, as the two below.
  text: string
  // It says what a new one says, so there is nothing to put back.
  isStarter: boolean
  // The reply to somebody made up, after a review that found nothing and after one that did.
  clean: string
  withProblems: string
}

export interface TemplateRequest {
  locale: string
}

export interface TemplateTextRequest extends TemplateRequest {
  text: string
}

/** GET /api/settings/about */
export interface AboutInfo {
  version: string
  settingsFolder: string
  dataFolder: string
}

/** POST /api/settings/reveal, which answers a RevealAnswer. */
export interface RevealRequest {
  folder: 'settings' | 'data' | 'files'
}

// --- Setup ---

/** One of the locales of translate.wordpress.org. */
export interface LocaleInfo {
  // As every other answer names it: "tr", "pt-br", "nl/formal".
  id: string
  // WordPress's own code: "tr_TR", "nl_NL_formal".
  wp: string
  // In English: "Turkish", "Dutch (formal)".
  name: string
}

/** GET /api/locales. PUT /api/locale, with { locale: <id> }, makes one the person's own and answers the same. */
export interface LocalesAnswer {
  locales: LocaleInfo[]
  // Absent until the person has chosen one.
  current?: string
  // The ids last chosen, the newest first, the current one included.
  recent: string[]
  // After a change: what the locale had none of and is fetched now. Absent when
  // there is nothing to fetch.
  getting?: LocalePart[]
}

/** What belongs to a locale, and is fetched when it is chosen. */
export type LocalePart = 'glossary' | 'memory' | 'rules'

/**
 * How one of them stands. here: count is of terms or strings, and rules have
 * none. waiting: it begins when another download, or a file, has ended.
 * incomplete: a memory whose download broke off before the server started, and
 * isIncomplete the same of one that has failed since. none:
 * nothing is published for the locale, or of its rules only a draft. declined:
 * the person does without it. missing: not here, and nobody has asked for it
 * since the server started.
 */
export type PartState =
  | { state: 'here'; count?: number }
  | { state: 'running'; done?: number; total?: number }
  | { state: 'waiting' | 'declined' | 'missing' | 'incomplete' }
  | { state: 'none'; hasDraft?: true }
  | { state: 'failed'; problem: SetupProblem; isIncomplete?: true }

/**
 * GET /api/setup/parts, for the locale of the settings: empty without one.
 * POST /api/setup/parts, with { part }, fetches one that is not here, and
 * answers the same.
 */
export interface PartsAnswer {
  locale?: LocaleInfo
  parts?: Record<LocalePart, PartState>
}

/** GET /api/setup, and the answer of every change below that is done at once. */
export interface SetupAnswer {
  // The same as in SystemInfo.
  setup: SetupInfo
  locale?: LocaleInfo
  // How many of each there are for the locale. glossaryTerms counts what the
  // person changed beside what was fetched, so it is good for "some or none".
  glossaryTerms: number
  memoryStrings: number
  hasRules: boolean
  draftEngine: DraftEngineId
  // Whether there is a key. A key itself is never sent.
  keys: { deepl: boolean; openai: boolean }
  // What a reply is made of: the WordPress.org user name, and a template for the
  // locale. Both are changed by the routes of the settings.
  replies: { user: boolean; template: boolean }
  // Whether the person has said yes or no to sharing totals.
  usageAnswered: boolean
  // What is wrong with the config, in words to show.
  problem?: string
  // As in SystemInfo.
  hasBrokenSettings?: true
}

/**
 * What is left to do for an AI. not-installed: polyglots can install it.
 * not-found: the person told polyglots where it is, and it is not there.
 * broken: it is there and does not start.
 */
export type ReviewerState = 'ready' | 'not-installed' | 'not-found' | 'broken' | 'signed-out' | 'not-connected'

/**
 * GET /api/setup/reviewers, which can take some seconds the first time.
 * POST /api/setup/reviewers/check looks again and asks each about its account.
 * PUT /api/setup/reviewer, with { reviewer }, chooses one that is ready. With
 * { model } beside it, the id of one of its AgentModelsAnswer or '', it is told to use that.
 */
export interface ReviewersAnswer {
  // What the settings name, which is no choice of the person's at first.
  chosen: SystemInfo['reviewer']
  // Those that can be used on this computer or be made ready, the ready first.
  choices: Array<{ id: SystemInfo['reviewer']; state: ReviewerState }>
}

/** GET /api/setup/published: what polyglots-data has for the locale. Asked over the network. */
export type PublishedAnswer =
  | { answered: false }
  | {
      answered: true
      // Absent when there is none.
      memory?: { strings: number; projects: number; bytes: number; builtAt: string }
      rules: 'maintained' | 'draft' | 'none'
      // WordPress.org user names.
      maintainers: string[]
    }

/**
 * Why something was not done. The engine's own messages are for a terminal,
 * and name commands to run there, so they stay in the server.
 *
 * no-answer: the network, or the site. nothing-there: the site has none for
 * the locale. too-new: it needs a newer polyglots. unreadable: the file is not
 * what it should be. other-locale: it is for another language. no-locale: it
 * does not say for which. empty: nothing in it for the locale. disk: it could
 * not be written. run-going: a run has started since, and nothing was changed
 * under it. The last four are of an AI, by what went wrong: not-found is one
 * that was installed and still is nowhere to be seen.
 */
export type SetupProblem =
  | 'no-answer' | 'nothing-there' | 'too-new' | 'unreadable' | 'other-locale' | 'no-locale' | 'empty' | 'disk' | 'run-going' | 'unknown'
  | 'install' | 'not-found' | 'sign-in' | 'connect'

type Work<About, Going, Result> = About & { startedAt: number } & (
  | ({ state: 'running' } & Going)
  | ({ state: 'done' } & Result)
  | { state: 'failed'; problem: SetupProblem }
)

/**
 * Work that goes on in the server, one of each kind at a time, and how the last
 * one ended. It is kept until the server stops, so a page that is loaded again
 * finds it.
 *
 * GET /api/setup/works. `changed: 'setup'` tells when one starts or ends; how
 * far it is, a page asks for.
 *
 * POST /api/setup/cancel, with { work }, ends the setup of an AI, or the reading
 * of a file, of which nothing is added then. A download ends before it writes
 * its next piece; what a memory has got by then stays.
 */
export interface SetupWorks {
  // POST /api/setup/glossary, with { from: 'wporg' }, or { from: 'file', fileId } for a .csv.
  glossary?: Work<
    { locale: string; from: 'wporg' | 'file' },
    object,
    // removed: what the person had changed and translate.wordpress.org has
    // changed since. Texts of the glossary.
    { terms: number; removed: Array<{ term: string; mine?: string; theirs: string[] }> }
  >
  // POST /api/setup/memory, with { from: 'published' }, or { from: 'file', fileId } for a .tmx or a .po.
  memory?: Work<
    { locale: string; from: 'published' | 'file' },
    // Without numbers while it is on its way or being read.
    { done?: number; total?: number },
    // added: those the memory did not have. Not known for a file.
    { strings: number; added?: number }
  >
  // POST /api/setup/rules. It never replaces rules that are there.
  rules?: Work<{ locale: string }, object, object>
  // POST /api/setup/reviewers/connect, with { reviewer, install }: install is
  // the person's yes to a download, without which nothing is installed.
  // An AI that is ready is chosen.
  reviewer?: Work<
    { reviewer: 'claude' | 'antigravity' | 'codex'; installs: boolean },
    // signInUrl: the page that was opened, for a browser that did not come up.
    { stage: 'install' | 'sign-in' | 'connect'; signInUrl?: string },
    object
  >
}

// --- Fetch, and Translate ---

// approved: reviewed again, as `--get approved` does. See ReviewOptions.approved.
export type FetchGet = 'waiting' | 'untranslated' | 'approved'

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

/** GET /api/draft-engines: what can write the first draft of a translation. No key is ever in it. */
export interface DraftEngines {
  // The one of the settings.
  chosen: DraftEngineId
  // Without the local model where that is not offered: see LocalModelInfo.
  engines: Array<{
    id: DraftEngineId
    // What is missing before it can be used. program: what runs the local
    // model does not answer.
    needs?: 'key' | 'model' | 'program'
    // Which local model it is.
    model?: string
  }>
}

// --- Statistics and Glossary ---

/**
 * GET /api/stats/status: whether there is a finished run to count, of the
 * locale of the settings, or of any while there is none. The numbers
 * themselves, GET /api/stats?range=30d, 90d, 1y or all, are for the document in
 * the frame alone: their type is StatsPayload (src/stats/page/model.ts), and a
 * screen that imported it would have Node's types.
 */
export interface StatsStatus {
  locale?: LocaleInfo
  hasRuns: boolean
}

/**
 * GET /api/glossary/status, for the locale of the settings. hasTerms: whether
 * there is anything to edit, a term of translate.wordpress.org or one of the
 * person's own. isComing: it is fetched or added now, or will be next.
 *
 * What the editor in the frame reads and sends is with its code, in
 * src/glossary/editor/page/session-host.ts, for the same reason as above.
 */
export interface GlossaryStatus {
  locale?: LocaleInfo
  hasTerms: boolean
  isComing: boolean
}

// --- The event stream ---

/**
 * One message of GET /api/events, as the data of a server-sent event.
 *
 * It has the new events of every job, and none of before: those are GET
 * /api/runs/:id's, after the last number that the page has seen. The notices
 * say only what to ask for again.
 */
export type StreamMessage = { job: string; seq: number; event: JobEvent['event'] } | { changed: Changed } | { stopping: true }

export type Changed = 'setup' | 'settings' | 'jobs' | 'session'
