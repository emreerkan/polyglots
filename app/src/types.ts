import type { CodexEffort } from './config.js'

export type Locale = string

export interface TranslationUnit {
  key: string
  msgid: string
  msgctxt?: string
  msgidPlural?: string
  comments: string[]
  references: string[]
}

export interface DraftResult {
  key: string
  drafts: string[]
}

// What the user picks. Distinct from the engine's identity below: a choice is
// a stable name in config and on the command line, while an identity has to say
// which model produced a draft, because the draft cache keys on it.
//
// `local` was called `qwen` until 0.23, after the first model it ran, although
// any Ollama model could be configured. The old name is still read wherever a
// person can type it or have saved it (normalizeDraftEngine), and is never
// written.
//
// `none` drafts nothing: translate fills what the translation memory holds and
// leaves the rest untranslated. It has no engine and no identity below,
// because it never produces a draft to key.
export type DraftEngineChoice = 'deepl' | 'openai' | 'local' | 'none'

// Which protocol a local model server speaks. Stated in config rather than
// guessed per run: Ollama answers /v1/models too, and a run must not change
// protocol because a probe answered differently today.
export type LocalServerKind = 'ollama' | 'openai-compatible'

// How an engine identifies the drafts it produced. A local runner names the
// model it loaded: two models behind one name would serve one model's drafts
// as the other's, which is the defect the review side had with --model. An
// OpenAI-compatible server is named as well, because its model id is whatever
// that server calls it (see localModelId).
export type DraftEngineName = 'deepl' | 'openai' | `ollama:${string}` | `openai-compatible:${string}`

export interface DraftEngine {
  readonly name: DraftEngineName
  translate(units: TranslationUnit[], locale: Locale, nplurals: number): Promise<DraftResult[]>
}

export interface ReviewInput {
  key: string
  msgid: string
  msgctxt?: string
  msgidPlural?: string
  comments: string[]
  drafts: string[]
  // What the draft still fails after mechanical repairs, as "rule: message".
  // Absent for a clean draft, which keeps its cache key as it always was.
  automatedChecks?: string[]
  // A setting WordPress code reads, decided by the translator comment.
  control?: boolean
  // The glossary terms the source contains, with their approved translations,
  // for every reviewer: the prompt renders each term's rows, and the draft
  // review's cache key covers them.
  glossary?: Array<{ term: string; translations: string[]; rows: GlossaryMatchRow[] }>
}

// One translation a glossary term has, with the part of speech and note the
// row it came from carries. Empty fields are left out rather than kept as "",
// so the prompt omits them too.
export interface GlossaryMatchRow {
  translation: string
  pos?: string
  note?: string
}

export interface ReviewResult {
  key: string
  text: string[]
  fuzzy: boolean
  reason: string
}

export interface TmEntry {
  source: string
  target: string
  locale: Locale
  context?: string
  project?: string
  // Set only when every project the string came from is long text (readmes,
  // release notes), where polyglots-data marks the unit x-weight low. Such a
  // wording was chosen for prose, so it answers after the rows chosen for an
  // interface rather than beside them. Absent means normal.
  weight?: 'low'
}

export interface TmMatch extends TmEntry {
  score: number
}

export interface GlossaryEntry {
  locale: Locale
  sourceTerm: string
  translation: string
  partOfSpeech?: string
  notes?: string
}

export interface AuditEntry extends TranslationUnit {
  msgstr: string[]
  fuzzy: boolean
}

export type Severity = 'error' | 'suspect'

export interface Finding {
  rule: string
  severity: Severity
  message: string
}

// What a review run says while it goes, and at its end. They live beside the
// reducers that read them, because the web interface's page takes them too.
export type { ReviewEntry, ReviewEntryOutcome, ReviewEvent, ReviewSummary } from './progress/events.js'

export type ConsistencyScope = 'core' | 'all'

export interface ConsistencyEntry {
  translation: string
  count: number
}

/**
 * Which agent CLI adjudicates a review.
 *
 * A setting rather than a per-run choice: it is a standing preference about
 * which subscription to spend. Each run still records the one it used, because
 * verdicts are cached per engine and no two providers agree.
 */
export type ReviewProvider = 'claude' | 'antigravity' | 'codex'

/**
 * What adjudicates a review: an agent CLI, or a local model.
 *
 * Kept apart from ReviewProvider, which is the set of CLIs polyglots spawns
 * and which discovery, doctor and the menu's `p` iterate. `local` is
 * experimental and opt-in only (`config set reviewProvider local`), so nothing
 * that cycles or auto-selects providers ever sees it.
 */
//
// `none` is no reviewer at all: review runs the rules only, as --no-ai does,
// and translate writes nothing a model would have had to judge. A choice a
// person makes on purpose, in setup or by config set, for working without AI
// or any third-party service; like `local`, nothing that cycles providers
// ever lands on it.
export type ReviewChoice = ReviewProvider | 'local' | 'none'

/** One local model server's settings. */
export interface LocalServerSettings {
  baseUrl: string
  model: string
  // The context window, in tokens, when the person knows it. For Ollama it is
  // also sent as num_ctx, which makes it true rather than advisory; other
  // servers fix their context when the model is loaded.
  contextLength?: number
}

export interface PolyglotsConfig {
  // Absent until the person chooses one; nothing is assumed. See src/cli/locale.ts.
  defaultLocale?: Locale
  defaultDraftEngine: DraftEngineChoice
  // Which agent CLI judges translations. `antigravity` needs the polyglots MCP
  // server registered with it first; notes/antigravity.md has the setup.
  // `local` is the experimental local-model reviewer (notes/local-models.md).
  reviewProvider: ReviewChoice
  // The reviewer's own login on translate.wordpress.org. Only used to build the
  // link in the requester message, which points at their translations in the
  // project they just reviewed. Empty means no link is built: an unfiltered
  // page would show everybody's work and the message would be claiming it.
  wporgUsername: string
  // Where the local runner lives and which model to load. Only read when the
  // chosen engine or reviewer is `local` and localServerKind is `ollama`.
  ollama: LocalServerSettings
  // Which of the two local server settings the `local` engine and reviewer use.
  localServerKind: LocalServerKind
  // An LM Studio, llama.cpp server or vLLM. The model is empty until chosen,
  // since there is no default model an arbitrary server can be assumed to hold.
  openaiCompatible: LocalServerSettings
  batchSize: number
  // Absent means the folder polyglots runs in. Where fetch saves its exports
  // when --out-dir is not given (fetchOutDir in src/commands/fetch.ts).
  fetchDir?: string
  consistencyTtlDays: number
  // Where config add-name used to keep names, per locale. They now live in
  // each locale's rules file; this is read only to move them there
  // (src/rules/legacy-names.ts), and for a locale whose file could not take
  // them, by review, so a name is never lost on the way.
  properNouns?: Record<string, string[]>
  // Extra local model servers to list models from, beyond the loopback ports
  // that are always tried. Read only by discovery, never by a run or a hash.
  localModelServers: string[]
  // Seconds a local server may send nothing, before its first chunk or
  // between two, before the reply is abandoned as cut off. Read by runs only,
  // never by a hash: it decides when to give up, not what is asked.
  localIdleTimeout: number
  // Opt-in anonymous usage totals (src/usage). Absent until the person has
  // answered, which counts as no: nothing is sent and no install id exists.
  // DO_NOT_TRACK turns it off whatever this says.
  usageStats?: boolean
  // Absent means on. Whether to ask npm once a day for a newer version (src/update).
  updateCheck?: boolean
  // Absent means off. Keeps each batch's prompt and agent output beside the
  // run log (src/logs/debug.ts); --debug and POLYGLOTS_DEBUG=1 do the same.
  debug?: boolean
  // Absent means ask. Whether a run with a problem offers to send a report to
  // the maintainer (src/report/send.ts); `never` stops the offer, not the logs.
  problemReports?: 'ask' | 'never'
  // Absent means off. Whether the app syncs a glossary wp.org says has
  // changed without asking, when nothing would be lost
  // (src/tui/glossary-autosync.ts). Only the app reads it; a CLI command never
  // syncs by itself. Not part of any hash: it decides when a sync runs, and
  // the sync itself is what moves configHash.
  autoSyncGlossary?: boolean
  // Absent means off. Whether the web interface starts when the person signs in
  // to the computer. Only its settings change it, and `config set` does not
  // know it: the login item has to be written with it
  // (setStartAtSignIn in src/serve/services.ts), or the two would disagree.
  startAtSignIn?: boolean
  // Absent means codex decides (its own config.toml). Overrides for the codex
  // review provider only; neither field is ever defaulted.
  codex?: { model?: string; effort?: CodexEffort }
  // Absent means the agent decides, as it did before there was a choice here.
  // An id that --model takes, never the name an agent shows for it. The key
  // with no model in it says that the person was asked and left it to the
  // agent: src/serve/api/agent-models.ts chooses none for them then.
  claude?: { model?: string }
  antigravity?: { model?: string }
}

export interface Secrets {
  DEEPL_API_KEY?: string
  OPENAI_API_KEY?: string
}
