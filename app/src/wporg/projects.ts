import { findAll, findFirst, parseHtml, textOf } from './html.js'
import { localeFileTag, resolveLocale, splitLocale } from './locales.js'
import type { Locale } from '../types.js'

const ORIGIN = 'https://translate.wordpress.org'

// Projects with a page per slug, whose sub-projects are read from that page.
export type DirectoryType = 'wp-themes' | 'wp-plugins'

// Core, meta and app projects: a path of any depth that names one project.
export type PathType = 'wp' | 'meta' | 'apps'

export type ProjectType = DirectoryType | PathType

export const isPathType = (type: ProjectType | undefined): type is PathType =>
  type === 'wp' || type === 'meta' || type === 'apps'

// Which strings to fetch. It also decides the action: untranslated strings are
// translated and the others reviewed, so a run can never translate over the
// submissions other contributors are waiting on.
export type FetchStatus = 'waiting' | 'untranslated' | 'approved'

// What each choice asks GlotPress for. "waiting" is the name a person picks,
// and it means everything a reviewer has to decide on: fuzzy strings are that
// too, whether a contributor left them so or an import of changed originals
// did. Asking for waiting alone skipped projects whose open strings were all
// fuzzy, and left the fuzzy ones out of every export that did run.
//
// "approved" is what GlotPress calls current, and that alone: a fuzzy string
// was approved once, and is in "waiting" already.
const STATUS_FILTER: Record<FetchStatus, string> = { waiting: 'waiting_or_fuzzy', untranslated: 'untranslated', approved: 'current' }

// The same choice as the counts and messages name it.
export const STATUS_WORDS: Record<FetchStatus, string> = { waiting: 'waiting or fuzzy', untranslated: 'untranslated', approved: 'approved' }

/**
 * A project as a line of input named it.
 *
 * `type` is absent for a bare slug, which is resolved by asking wp.org. `branch`
 * is a plugin's sub-project (`dev`, `stable`, `dev-readme`, `stable-readme`) and
 * is only present when a URL named one; a theme has none. For a core, meta or
 * app project `slug` is the rest of the path, slashes included: `dev/admin`.
 */
export interface ProjectRef {
  type?: ProjectType
  slug: string
  branch?: string
}

// /locale/<locale>/default/<type>/<slug>/ and /projects/<type>/<slug>[/<branch>]/<locale>/default/
const LOCALE_URL = /\/locale\/[^/]+\/[^/]+\/(wp-themes|wp-plugins)\/([^/?#]+)/
const PROJECT_URL = /\/projects\/(wp-themes|wp-plugins)\/([^/?#]+)(?:\/([^/?#]+))?\/[^/?#]+\/[^/?#]+/
// wp-plugins/<slug>[/<branch>] and wp-themes/<slug>: the form the fetch tables
// print for a line, so a row can be pasted back, and the one people write.
const SHORT = /^(?:wp-plugins\/([^/\s]+)(?:\/([^/\s]+))?|wp-themes\/([^/\s]+))\/?$/i
// wp/dev/admin, meta/forums: the path in a project's URL.
const PATH = /^(wp|meta|apps)\/([^\s?#]+)$/i
const PATH_URL = /^https?:\/\/[^/]+\/(?:projects|locale\/[^/]+\/[^/]+)\/((?:wp|meta|apps)\/[^\s?#]+)/i

/**
 * A core, meta or app project from its path, or undefined.
 *
 * A URL ends in a locale and a set, which are not part of the path. They are
 * dropped only when wp.org has that pair, since a URL without them can end in
 * two ordinary segments: wp/dev/admin/network.
 */
function parsePath(text: string, fromUrl: boolean): ProjectRef | undefined {
  const match = PATH.exec(text)
  if (!match) return undefined
  const parts = match[2]!.toLowerCase().split('/').filter(Boolean)
  if (fromUrl && parts.length > 2 && resolveLocale(parts.slice(-2).join('/'))) parts.splice(-2)
  return parts.length === 0 ? undefined : { type: match[1]!.toLowerCase() as PathType, slug: parts.join('/') }
}

function parseLine(line: string): ProjectRef | undefined {
  const text = line.trim()
  if (text === '') return undefined
  if (!/^https?:\/\//i.test(text)) {
    const short = SHORT.exec(text)
    if (short?.[3]) return { type: 'wp-themes', slug: short[3].toLowerCase() }
    if (short?.[1]) {
      const slug = short[1].toLowerCase()
      return short[2] ? { type: 'wp-plugins', slug, branch: short[2].toLowerCase() } : { type: 'wp-plugins', slug }
    }
    return parsePath(text, false) ?? { slug: text.toLowerCase() }
  }

  const local = LOCALE_URL.exec(text)
  if (local) return { type: local[1] as DirectoryType, slug: local[2]!.toLowerCase() }

  // A theme's project URL is /projects/wp-themes/<slug>/<locale>/default/, so
  // the segment after the slug is a locale, not a branch. Only a plugin has one.
  const project = PROJECT_URL.exec(text)
  if (project) {
    const type = project[1] as DirectoryType
    const slug = project[2]!.toLowerCase()
    return type === 'wp-plugins' && project[3] ? { type, slug, branch: project[3].toLowerCase() } : { type, slug }
  }
  const path = PATH_URL.exec(text)
  const ref = path && parsePath(path[1]!, true)
  if (ref) return ref
  // A URL that names no project is kept as a slug of itself, so it is reported
  // as not found rather than dropped without a word.
  return { slug: text }
}

/**
 * One project per non-blank line, duplicates dropped.
 *
 * Accepts the two URL shapes a browser shows for a project, the short
 * type/slug[/branch] form, core, meta and app paths, and bare slugs.
 * The locale in a URL is ignored: a list pasted from another locale's pages
 * should not quietly produce a run in that locale.
 */
export function parseProjectLines(text: string): ProjectRef[] {
  const seen = new Set<string>()
  const refs: ProjectRef[] = []
  for (const line of text.split(/\r?\n/)) {
    const ref = parseLine(line)
    if (!ref) continue
    const key = `${ref.type ?? ''}\u0000${ref.slug}\u0000${ref.branch ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    refs.push(ref)
  }
  return refs
}

export interface SubProject {
  // undefined for a theme, and for a core, meta or app project: one project each.
  branch: string | undefined
  untranslated: number
  waiting: number
  fuzzy: number
  approved: number
}

/** The strings in a sub-project that a run in this status would work on. */
export function workIn(row: SubProject, status: FetchStatus): number {
  return status === 'waiting' ? row.waiting + row.fuzzy : row[status]
}

const count = (text: string): number => Number.parseInt(text.replace(/[^\d]/g, ''), 10) || 0

/**
 * The sub-project table of a locale project page, one row per sub-project.
 *
 * The branch is read from each row's link rather than from its label, since the
 * link is the path the export is built from and the label is display text.
 */
export function readSubProjects(html: string, type: DirectoryType): SubProject[] {
  const rows: SubProject[] = []
  for (const tr of findAll('tr', parseHtml(html))) {
    const href = findFirst('td.set-name a', tr)?.attribs.href
    if (!href) continue
    const stat = (name: string) => count(textOf(findAll(`td.stats.${name}`, tr)))
    // /projects/<type>/<slug>[/<branch>]/<locale>/<set>/: a plugin has a branch
    // segment and a theme does not, and the set is whatever the run is in.
    const path = new RegExp(
      type === 'wp-plugins' ? '/projects/wp-plugins/[^/]+/([^/]+)/[^/]+/[^/]+/' : '/projects/wp-themes/[^/]+/[^/]+/[^/]+/',
    ).exec(href)
    if (!path) continue
    rows.push({
      branch: type === 'wp-plugins' ? path[1] : undefined,
      untranslated: stat('untranslated'),
      waiting: stat('waiting'),
      fuzzy: stat('fuzzy'),
      approved: stat('translated'),
    })
  }
  return rows
}

/** Where a core, meta or app project's counts come from: every locale's, in one answer. */
export function projectApiUrl(type: PathType, slug: string): string {
  return `${ORIGIN}/api/projects/${type}/${slug}/`
}

/**
 * One locale's counts from `projectApiUrl`. `no-project` is a path that only
 * holds other projects, such as apps/android, and `no-set` a project this
 * locale does not have. Throws on an answer of any other shape, so that a page
 * sent in its place is not read as a project with nothing to do.
 */
export function readTranslationSet(body: string, locale: Locale): SubProject | 'no-project' | 'no-set' {
  const sets = (JSON.parse(body) as { translation_sets?: unknown } | null)?.translation_sets
  if (!Array.isArray(sets)) throw new Error('the answer has no translation sets')
  if (sets.length === 0) return 'no-project'
  const { slug, set } = splitLocale(locale)
  const row = (sets as Record<string, unknown>[]).find((s) => s.locale === slug && s.slug === set)
  if (!row) return 'no-set'
  const number = (field: string): number => {
    const value = row[field]
    if (typeof value !== 'number') throw new Error(`the answer has no ${field}`)
    return value
  }
  return {
    branch: undefined,
    untranslated: number('untranslated_count'),
    waiting: number('waiting_count'),
    fuzzy: number('fuzzy_count'),
    approved: number('current_count'),
  }
}

/**
 * The paths of the projects directly under a core project, from its
 * `projectApiUrl` answer: wp/dev has wp/dev/cc and wp/dev/admin, and
 * wp/dev/admin has wp/dev/admin/network.
 */
export function readCoreParts(body: string): string[] {
  const parts = (JSON.parse(body) as { sub_projects?: unknown }).sub_projects
  if (!Array.isArray(parts)) return []
  return (parts as Record<string, unknown>[]).flatMap(({ path }) =>
    typeof path === 'string' && path.startsWith('wp/') ? [path.slice('wp/'.length)] : [],
  )
}

export function localePageUrl(type: DirectoryType, slug: string, locale: Locale): string {
  const { slug: localeSlug, set } = splitLocale(locale)
  return `${ORIGIN}/locale/${localeSlug}/${set}/${type}/${slug}/`
}

export function projectPath(type: ProjectType, slug: string, branch: string | undefined): string {
  return branch ? `${type}/${slug}/${branch}` : `${type}/${slug}`
}

// One name of a path. Nothing that could end an address or an attribute, as the
// path below goes into a message that is posted.
const PATH_NAME = '[A-Za-z0-9][A-Za-z0-9._-]*'
const PROJECT_PATH = new RegExp(
  `^(?:wp-plugins/${PATH_NAME}/(?:dev|stable)(?:-readme)?|wp-themes/${PATH_NAME}|(?:wp|meta|apps|patterns)(?:/${PATH_NAME})+)$`,
)

/** The header that a fetched file has its project in, since it can be renamed. */
export const PROJECT_HEADER = 'X-Polyglots-Project'

/**
 * The project path that a file's header names, or undefined. Anybody can have
 * written the file, so it is taken only in a shape that projectPath gives.
 */
export function readProjectPath(headers: Record<string, string>): string | undefined {
  const path = headers[PROJECT_HEADER]?.trim() ?? ''
  return isProjectPath(path) ? path : undefined
}

/** Whether it has the shape of a project's path, and nothing that could end an address or an attribute. */
export const isProjectPath = (path: string): boolean => PROJECT_PATH.test(path)

export function exportUrl(
  type: ProjectType,
  slug: string,
  branch: string | undefined,
  locale: Locale,
  status: FetchStatus,
): string {
  const path = projectPath(type, slug, branch)
  const { slug: localeSlug, set } = splitLocale(locale)
  return `${ORIGIN}/projects/${path}/${localeSlug}/${set}/export-translations/?filters%5Bstatus%5D=${STATUS_FILTER[status]}&format=po`
}

// The shape `translationsUrl` reads a project back out of, so a fetched file's
// requester message links to the right page without anyone renaming it.
export function projectFileName(type: ProjectType, slug: string, branch: string | undefined, locale: Locale): string {
  const tag = localeFileTag(locale)
  // GlotPress writes the slashes of a path as hyphens in its own export's name.
  const name = slug.replaceAll('/', '-')
  return branch ? `${type}-${name}-${branch}-${tag}.po` : `${type}-${name}-${tag}.po`
}
