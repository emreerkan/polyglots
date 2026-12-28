import { existsSync } from 'node:fs'
import { ANTIGRAVITY_MIN_BATCH, batchAdvice } from '../../agent/providers.js'
import { isSecretName, UsageError } from '../../cli/args.js'
import { coerceCodexValue, coerceConfigValue } from '../../cli/config-values.js'
import { CODEX_EFFORTS, configuredLocale, savedSecrets, SECRET_KEYS } from '../../config.js'
import { resolveLocalTarget } from '../../draft/local-chat.js'
import { configDir, dataDir } from '../../paths.js'
import { localReviewBatchSize } from '../../review/local.js'
import { pushRecent } from '../../tui/state.js'
import type { PolyglotsConfig, Secrets } from '../../types.js'
import { previewUsagePayload, usageStatus } from '../../usage/index.js'
import { localeDisplayName, localeId, WPORG_LOCALES } from '../../wporg/locales.js'
import type { AboutInfo, KeyRequest, KeyState, LocaleOption, LocalModelInfo, RevealAnswer, RevealRequest, Settings, SettingValues, UsageInfo } from '../api-types.js'
import { pastedKey } from '../api-key.js'
import { fileAddress, isInBundle } from '../file-address.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'
import { routes as folderRoutes } from './settings-folders.js'
import { routes as templateRoutes } from './settings-templates.js'

// Owner: Settings and About.
// The config, the API keys, and what the About page says.
//
// Two rules hold for every answer from here. An API key is never in one, not
// even masked as the command masks it: the page learns only that there is one.
// And a refusal has words of its own, because the engine's name config keys
// and commands to type, and repeat what was typed, which can be a key that
// was pasted into the wrong field.

// --- The settings ---

/** Undefined when they cannot be read. The reason names a path and is no use to the page, and the other settings can still be changed. */
function savedKeys(services: Services): Secrets | undefined {
  try {
    return services.loadSecrets()
  } catch {
    return undefined
  }
}

/** Whether an API key was put where a setting goes. A user name goes into a link that is posted, and a key can pass for one. */
function isKey(name: string, value: unknown, services: Services): boolean {
  if (typeof value !== 'string') return false
  const given = value.trim()
  // One that is not saved yet is known only by how it begins.
  if (name === 'wporgUsername' && /^sk-/.test(given)) return true
  let fromFile: Secrets | undefined
  try {
    // A key in the environment hides the one in the file.
    fromFile = savedSecrets()
  } catch {
    // ignored: there is nothing to compare with
  }
  return given !== '' && [savedKeys(services), fromFile].some((keys) => Object.values(keys ?? {}).includes(given))
}

function keyStates(services: Services): Settings['keys'] {
  const secrets = savedKeys(services)
  const stateOf = (name: keyof Secrets): KeyState => {
    if (process.env[name]) return 'environment'
    if (secrets === undefined) return 'unknown'
    return secrets[name] ? 'saved' : 'missing'
  }
  return Object.fromEntries(SECRET_KEYS.map((name) => [name, stateOf(name)])) as Settings['keys']
}

function settingsOf(services: Services): Settings {
  const config = readConfig(services)
  const locale = configuredLocale(config)
  const { reviewProvider, batchSize } = config
  const limit = reviewProvider === 'local' ? localReviewBatchSize(batchSize) : batchSize
  return {
    ...(locale === undefined ? {} : { defaultLocale: locale }),
    reviewProvider,
    codexEffort: config.codex?.effort ?? '',
    efforts: [...CODEX_EFFORTS],
    ...(config.codex?.model === undefined ? {} : { codexModel: config.codex.model }),
    defaultDraftEngine: config.defaultDraftEngine,
    batchSize,
    ...(limit < batchSize ? { batchLimit: limit } : {}),
    ...(batchAdvice(reviewProvider, batchSize) === undefined ? {} : { batchAdvised: ANTIGRAVITY_MIN_BATCH }),
    consistencyTtlDays: config.consistencyTtlDays,
    wporgUsername: config.wporgUsername,
    usageStats: config.usageStats === true,
    problemReports: config.problemReports ?? 'ask',
    updateCheck: config.updateCheck !== false,
    autoSyncGlossary: config.autoSyncGlossary === true,
    debug: config.debug === true,
    startAtSignIn: config.startAtSignIn === true,
    keys: keyStates(services),
  }
}

type Kind = 'string' | 'number' | 'boolean'

interface Setting {
  kind: Kind
  /** What to say of a value that cannot be. */
  refusal: string
  // Absent for one that config.ts has under the same name.
  patch?: (value: string | number | boolean, config: () => PolyglotsConfig) => Partial<PolyglotsConfig>
}

const ON_OFF = 'This can only be on or off.'

/** Everything PUT /api/settings takes. fetchDir is not in it: a path is chosen in settings-folders.ts. */
const SETTINGS: Record<keyof SettingValues, Setting> = {
  defaultLocale: { kind: 'string', refusal: 'translate.wordpress.org has no such locale. Choose one from the list.' },
  reviewProvider: { kind: 'string', refusal: 'There is no such reviewer. Choose one from the list.' },
  codexEffort: {
    kind: 'string',
    refusal: 'There is no such effort. Choose one from the list.',
    patch: (value, config) => {
      const { effort: _previous, ...rest } = config().codex ?? {}
      const effort = coerceCodexValue('codex.effort', String(value))
      return { codex: effort === undefined ? rest : { ...rest, effort } } as Partial<PolyglotsConfig>
    },
  },
  defaultDraftEngine: { kind: 'string', refusal: 'There is no such translation engine. Choose one from the list.' },
  batchSize: { kind: 'number', refusal: 'The batch size must be a whole number, 1 or more.' },
  consistencyTtlDays: { kind: 'number', refusal: 'The number of days must be a whole number, 0 or more.' },
  wporgUsername: { kind: 'string', refusal: 'A WordPress.org user name has only letters, digits, hyphens and underscores.' },
  usageStats: { kind: 'boolean', refusal: ON_OFF },
  problemReports: { kind: 'string', refusal: 'polyglots can only ask, or never ask.' },
  updateCheck: { kind: 'boolean', refusal: ON_OFF },
  autoSyncGlossary: { kind: 'boolean', refusal: ON_OFF },
  debug: { kind: 'boolean', refusal: ON_OFF },
  // The command does not know this one, so there is no check of its to share.
  startAtSignIn: { kind: 'boolean', refusal: ON_OFF, patch: (value) => ({ startAtSignIn: value === true }) },
}

/** The change of the config for one value, checked as the command checks it. */
function patchOf(name: string, value: unknown, config: () => PolyglotsConfig): Partial<PolyglotsConfig> {
  const setting = Object.hasOwn(SETTINGS, name) ? SETTINGS[name as keyof SettingValues] : undefined
  if (setting === undefined) throw new ApiError(400, 'There is no such setting.')
  const { kind, refusal, patch } = setting
  // The command reads words, and would take "yes" of one kind for another. A
  // number past the safe ones is refused by the config only when it is saved,
  // which is too late for the login item.
  if (typeof value !== kind || (kind === 'number' && !Number.isSafeInteger(value))) throw new ApiError(400, refusal)
  const given = value as string | number | boolean
  try {
    return patch?.(given, config) ?? { [name]: coerceConfigValue(name as keyof PolyglotsConfig, String(given)) }
  } catch (err) {
    if (err instanceof UsageError) throw new ApiError(400, refusal)
    throw err
  }
}

/** The locales chosen last, which the terminal app offers first. Not worth a failure: the locale is changed. */
function rememberLocale(services: Services, before: string | undefined, now: string): void {
  try {
    const state = services.loadTuiState()
    const recent = before === undefined ? state.recentLocales : pushRecent(state.recentLocales, before)
    services.saveTuiState({ ...state, recentLocales: pushRecent(recent, now) })
  } catch {
    // ignored: see above
  }
}

async function change({ body, services }: RequestContext): Promise<Settings> {
  const given = typeof body === 'object' && body !== null && !Array.isArray(body) ? Object.entries(body) : []
  if (given.length === 0) throw new ApiError(400, 'There is no setting to change.')
  // Before anything is done, so that a broken file is not taken for a value
  // that was refused.
  const config = readConfig(services)
  if (given.some(([name, value]) => isKey(name, value, services))) throw new ApiError(400, 'This is an API key. It belongs into the field for the key.')
  const patch: Partial<PolyglotsConfig> = Object.assign({}, ...given.map(([name, value]) => patchOf(name, value, () => config)))
  if (patch.startAtSignIn !== undefined) await services.setStartAtSignIn(patch.startAtSignIn)
  services.saveConfig(patch)
  const before = configuredLocale(config)
  if (patch.defaultLocale !== undefined && patch.defaultLocale !== before) rememberLocale(services, before, patch.defaultLocale)
  services.changes.tell('settings')
  return settingsOf(services)
}

// --- The API keys ---

function keyName(given: string | undefined): keyof Secrets {
  if (given === undefined || !isSecretName(given)) throw new ApiError(404, 'There is no such key.')
  return given
}

function saveKey({ params, body, services }: RequestContext): Settings {
  const name = keyName(params.name)
  const key = pastedKey((body as Partial<KeyRequest> | null | undefined)?.value)
  // The answer needs it, and a refusal after the key was saved would not be true.
  readConfig(services)
  services.saveSecret(name, key)
  services.changes.tell('settings')
  return settingsOf(services)
}

function removeKey({ params, services }: RequestContext): Settings {
  const name = keyName(params.name)
  readConfig(services)
  // An empty one is none, for loadSecrets and for every run. The name stays
  // in the file, which is the person's own and can have lines of theirs.
  services.saveSecret(name, '')
  services.changes.tell('settings')
  return settingsOf(services)
}

// --- What is only shown ---

const locales = (): LocaleOption[] =>
  WPORG_LOCALES.map(({ slug, set }) => localeId(slug, set)).map((id) => ({ id, name: localeDisplayName(id) }))

async function localModel({ services }: RequestContext): Promise<LocalModelInfo> {
  const config = readConfig(services)
  const { model } = config.localServerKind === 'openai-compatible' ? config.openaiCompatible : config.ollama
  // Before resolveLocalTarget, which throws then, with a command to type.
  if (model.trim() === '') return { state: 'none' }
  // Its message names commands, and its address can have a password in it.
  const { state } = await services.checkLocalModel(resolveLocalTarget(config))
  return { state, model }
}

function usage({ services }: RequestContext): UsageInfo {
  const config = readConfig(services)
  return { status: usageStatus(config, process.env), payload: JSON.stringify(previewUsagePayload({ config, env: process.env }), null, 2) }
}

async function reveal({ body, services }: RequestContext): Promise<RevealAnswer> {
  const name = (body as Partial<RevealRequest> | null | undefined)?.folder
  // workingFolder reads the config by itself, and says of a broken one what it finds.
  if (name === 'files') readConfig(services)
  const folder = name === 'settings' ? configDir() : name === 'data' ? dataDir() : name === 'files' ? services.workingFolder() : undefined
  if (folder === undefined) throw new ApiError(400, 'There is no such folder.')
  if (!existsSync(folder)) throw new ApiError(404, 'There is nothing in this folder yet.')
  if (isInBundle(folder)) throw new ApiError(403, 'This folder is a program for your computer, so it is not opened.')
  return { opened: await services.openInBrowser(fileAddress(folder)) }
}

export const routes: Route[] = [
  { method: 'GET', path: '/api/settings', handler: ({ services }): Settings => settingsOf(services) },
  { method: 'PUT', path: '/api/settings', handler: change },
  // Replaced by Setup's GET /api/locales at the merge.
  { method: 'GET', path: '/api/settings/locales', handler: locales },
  { method: 'PUT', path: '/api/settings/keys/:name', handler: saveKey },
  { method: 'DELETE', path: '/api/settings/keys/:name', handler: removeKey },
  { method: 'GET', path: '/api/settings/local-model', handler: localModel },
  { method: 'GET', path: '/api/settings/usage', handler: usage },
  {
    method: 'GET',
    path: '/api/settings/about',
    // Reads no config, so that it is there when the config is broken: the
    // person needs to know where the file is then.
    handler: ({ services }): AboutInfo => ({ version: services.version, settingsFolder: configDir(), dataFolder: dataDir() }),
  },
  { method: 'POST', path: '/api/settings/reveal', handler: reveal },
  ...folderRoutes,
  ...templateRoutes,
]
