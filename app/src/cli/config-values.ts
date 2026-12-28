import { fullPath } from '../commands/fetch.js'
import { CODEX_EFFORTS, DEFAULT_CONFIG, isHttpUrl } from '../config.js'
import { isModelId } from '../agent/model-names.js'
import type { PolyglotsConfig, ReviewProvider } from '../types.js'
import { parseDraftEngine, parseLocaleArg, parsePositiveInt, parseReviewProvider, UsageError } from './args.js'

// What `polyglots config set` takes for each setting, and what it makes of it.
// Apart from cli.ts because the web interface's settings go through the same
// checks (src/serve/api/settings.ts): two lists of what a value may be would
// drift, and the page would save what the command refuses. The words of a
// refusal are for a person at a prompt. The page has its own.

// defaultLocale named first and by hand: it has no default, so it is not a key
// of DEFAULT_CONFIG, and leaving it out would make it impossible to set.
// usageStats likewise: absent means never asked, so it has no default either.
// updateCheck too: absent means on, so it is not written into every config.
// debug likewise, absent meaning off, and problemReports, absent meaning ask.
// autoSyncGlossary, absent meaning off, is the app's alone, but kept here so
// it is set and listed the way every other on/off key is. fetchDir, absent
// meaning the current folder.
export const CONFIG_KEYS = ['defaultLocale', ...Object.keys(DEFAULT_CONFIG), 'usageStats', 'updateCheck', 'debug', 'problemReports', 'autoSyncGlossary', 'fetchDir'] as Array<
  keyof PolyglotsConfig
>
// The parts of the two local server settings, settable on their own. Dotted
// rather than a nested `config set ollama '{...}'`, because nobody should have
// to type JSON to change a model name.
const SERVER_KEYS = [
  'ollama.model',
  'ollama.baseUrl',
  'ollama.contextLength',
  'openaiCompatible.model',
  'openaiCompatible.baseUrl',
  'openaiCompatible.contextLength',
] as const
export type ServerKey = (typeof SERVER_KEYS)[number]
type ServerGroup = 'ollama' | 'openaiCompatible'
type ServerField = 'model' | 'baseUrl' | 'contextLength'

export function isServerKey(key: string): key is ServerKey {
  return (SERVER_KEYS as readonly string[]).includes(key)
}

export function splitServerKey(key: ServerKey): [ServerGroup, ServerField] {
  return key.split('.') as [ServerGroup, ServerField]
}

// What a review agent is told instead of what it would choose. Their own group
// rather than part of SERVER_KEYS: there is no server, no URL and no model
// check to run after saving, and an empty value removes the key instead of
// being refused.
export const AGENT_KEYS = ['claude.model', 'antigravity.model', 'codex.model', 'codex.effort'] as const
export type AgentKey = (typeof AGENT_KEYS)[number]

export function isAgentKey(key: string): key is AgentKey {
  return (AGENT_KEYS as readonly string[]).includes(key)
}

export function splitAgentKey(key: AgentKey): [ReviewProvider, 'model' | 'effort'] {
  return key.split('.') as [ReviewProvider, 'model' | 'effort']
}

/** What a config says for one of these keys. */
export function agentValue(config: PolyglotsConfig, key: AgentKey): string | undefined {
  const [provider, field] = splitAgentKey(key)
  return (config[provider] as { model?: string; effort?: string } | undefined)?.[field]
}

/** The change of the config that sets one of them, or takes it away. */
export function agentPatch(config: PolyglotsConfig, key: AgentKey, value: string | undefined): Partial<PolyglotsConfig> {
  const [provider, field] = splitAgentKey(key)
  const { [field]: _previous, ...rest } = (config[provider] ?? {}) as { model?: string; effort?: string }
  return { [provider]: value === undefined ? rest : { ...rest, [field]: value } }
}

// undefined for an empty value, which removes the override: the agent chooses
// for itself again, as an unset contextLength leaves it to the server.
export function coerceAgentValue(key: AgentKey, raw: string): string | undefined {
  const value = raw.trim()
  if (value === '') return undefined
  if (key === 'codex.effort') {
    if ((CODEX_EFFORTS as readonly string[]).includes(value)) return value
    throw new UsageError(`${key} must be one of ${CODEX_EFFORTS.join(', ')}, got "${raw}"`)
  }
  if (isModelId(value)) return value
  // agy shows a name with spaces everywhere but in one list, and --model wants
  // the id. Refused here, since every batch would fail on it later.
  const where = key === 'antigravity.model' ? '; agy models lists the ids, before the names' : ''
  throw new UsageError(`${key} must be the id of a model, without spaces, got "${raw}"${where}`)
}

export const SETTABLE_KEYS = [...CONFIG_KEYS, ...SERVER_KEYS, ...AGENT_KEYS].join(', ')

function parseHttpUrl(key: string, raw: string): string {
  const url = raw.trim()
  if (!isHttpUrl(url)) throw new UsageError(`${key} must be an http or https URL, got "${raw}"`)
  return url
}

export function isConfigKey(key: string): key is keyof PolyglotsConfig {
  return (CONFIG_KEYS as string[]).includes(key)
}

export function coerceConfigValue(key: keyof PolyglotsConfig, raw: string): PolyglotsConfig[typeof key] {
  switch (key) {
    case 'batchSize':
    case 'localIdleTimeout':
      return parsePositiveInt(key, raw)
    case 'consistencyTtlDays':
      if (!/^\d+$/.test(raw.trim())) throw new UsageError(`${key} must be a non-negative integer, got "${raw}"`)
      return Number(raw)
    case 'defaultDraftEngine':
      return parseDraftEngine(raw)
    case 'reviewProvider':
      return parseReviewProvider(raw)
    case 'localServerKind': {
      const kind = raw.trim()
      if (kind === 'ollama' || kind === 'openai-compatible') return kind
      throw new UsageError(`${key} must be ollama or openai-compatible, got "${raw}"`)
    }
    case 'openaiCompatible':
      throw new UsageError(
        'openaiCompatible has a model, a baseUrl and a contextLength; set them with: polyglots config set openaiCompatible.model <id> (or openaiCompatible.baseUrl <url>, openaiCompatible.contextLength <tokens>)',
      )
    case 'defaultLocale':
      return parseLocaleArg(raw)
    // Validated here as well as in the schema, so a typo is refused at the
    // moment it is typed rather than at the next review, where it would be
    // welded into a link posted under the reviewer's name.
    case 'wporgUsername': {
      const name = raw.trim()
      if (name !== '' && !/^[A-Za-z0-9_-]+$/.test(name)) {
        throw new UsageError(`${key} may only hold letters, digits, hyphens and underscores, got "${raw}"`)
      }
      return name
    }
    // Validated here as well as in the schema, so the person is told which
    // entry is wrong rather than an index into an array they typed as a list.
    case 'localModelServers':
      return raw
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)
        .map((entry) => parseHttpUrl(key, entry))
    // on and off, the words the issue and the docs use; true and false too,
    // since that is what config.json holds and what someone will type.
    case 'usageStats':
    case 'updateCheck':
    case 'debug':
    case 'autoSyncGlossary': {
      const value = raw.trim().toLowerCase()
      if (value === 'on' || value === 'true') return true
      if (value === 'off' || value === 'false') return false
      throw new UsageError(`${key} must be on or off, got "${raw}"`)
    }
    // Stored as a full path: a relative one would name another folder on every
    // run started somewhere else.
    case 'fetchDir':
      return fullPath(raw)
    case 'problemReports': {
      const value = raw.trim().toLowerCase()
      if (value === 'ask' || value === 'never') return value
      throw new UsageError(`${key} must be ask or never, got "${raw}"`)
    }
    case 'ollama':
      throw new UsageError(
        'ollama has a model, a baseUrl and a contextLength; set them with: polyglots config set ollama.model <name> (or ollama.baseUrl <url>, ollama.contextLength <tokens>)',
      )
  }
}

// undefined only for an empty contextLength, which unsets it: the server's
// own default applies again.
export function coerceServerValue(key: ServerKey, raw: string): string | number | undefined {
  const [, field] = splitServerKey(key)
  if (field === 'baseUrl') return parseHttpUrl(key, raw)
  if (field === 'contextLength') return raw.trim() === '' ? undefined : parsePositiveInt(key, raw)
  // Model names never hold whitespace, on Ollama or on any OpenAI-compatible
  // server, so a space inside is a typo or two arguments run together, and
  // would only surface as a 404 on batch one.
  const model = raw.trim()
  if (model === '' || /\s/.test(model)) throw new UsageError(`${key} must be a model name without spaces, got "${raw}"`)
  return model
}
