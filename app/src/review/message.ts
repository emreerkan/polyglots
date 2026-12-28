/**
 * The one-line message a reviewer posts back to the requester.
 *
 * Built from the run's own numbers so the sentence cannot drift from what the
 * results screen showed.
 *
 * The link was left empty at first, on the reasoning that only the reviewer
 * knows which translations page they mean. They do, and so does the run:
 * GlotPress names its exports after the project path, polyglots writes that
 * path into the header of the files it fetches, and the reviewer's own wp.org
 * login is a standing setting rather than a per-run choice. What survives of
 * that reasoning is the refusal to guess, in translationsUrl below: a file it
 * cannot read gets no link rather than a plausible one, since the message is
 * bound for a public forum and a wrong link sends a contributor to a 404 under
 * the reviewer's name.
 *
 * No link used to be an empty one, `<a href="">here</a>`, for the reviewer to
 * fill in. Nobody saw it in the source of a post, and posted it goes to the
 * page it stands on. So the words of the link go too, and noLinkReason says
 * what is missing, for the screen to say beside the message.
 */
import { basename } from 'node:path'
import { localeFileTag, splitLocale } from '../wporg/locales.js'
import { isProjectPath } from '../wporg/projects.js'

export interface ReportGroup {
  key: string
  // Agreement follows the real count, not the rounded one. A group of one prints
  // as `1`, so a plural noun beside it would be visibly wrong.
  singular: string
  plural: string
  rules: ReadonlySet<string>
}

// Everything a named group does not claim. A catch-all rather than a list, so a
// rule added later still reaches the sentence instead of silently vanishing
// from a breakdown that claims to account for every entry.
export const OTHER_GROUP = 'other'

// Order is print order. Glossary leads because it is the finding a requester can
// most readily act on: the terms are published, so the fix is lookup, not taste.
export const REPORT_GROUPS: readonly ReportGroup[] = [
  {
    key: 'glossary',
    singular: 'glossary inconsistency',
    plural: 'glossary inconsistencies',
    rules: new Set(['glossary', 'ai:glossary']),
  },
  {
    key: 'meaning',
    singular: 'meaning and fluency problem',
    plural: 'meaning and fluency problems',
    // Register sits here rather than under other: it is a judgement about
    // wording, which is what a requester hears in "meaning and fluency".
    rules: new Set(['ai:meaning', 'ai:fluency', 'ai:register']),
  },
  {
    key: 'title-case',
    singular: 'title-case issue',
    plural: 'title-case issues',
    rules: new Set(['title-case', 'ai:title-case']),
  },
]

export function groupFor(rule: string): string {
  for (const group of REPORT_GROUPS) {
    if (group.rules.has(rule)) return group.key
  }
  return OTHER_GROUP
}

/**
 * A count as the message should say it.
 *
 * Rounded to the nearest five once there is enough to round, because the exact
 * figure invites a requester to audit arithmetic against a tally they cannot
 * see, and the point of the sentence is the shape of the problem. The message is
 * posted in public on the team's o2 site, so it has to show that every string
 * was checked without reading like an audit of the person who wrote them. The
 * summary box beside it stays exact; that one is for the reviewer. Below five it
 * prints exactly: rounding a two to the nearest five would report zero of
 * something that demonstrably happened.
 *
 * `cap` is the total the sentence already claimed. Rounding up past it would
 * print more of something than there were entries altogether, 25 glossary
 * fixes out of 24 entries, so the rounding goes down instead. That is the one
 * direction an approximation cannot be allowed to err in a message someone
 * else will read.
 */
export function roundCount(n: number, cap = Number.POSITIVE_INFINITY): string {
  if (n < 5) return String(n)
  const nearest = Math.round(n / 5) * 5
  return `~${nearest > cap ? Math.floor(n / 5) * 5 : nearest}`
}

// "A", "A and B", "A, B and C". No serial comma, matching the prose everywhere
// else in this project.
function series(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]!}`
}

export const WPORG_BASE = 'https://translate.wordpress.org/projects'

// What the reviewer would have picked by hand: their own translations in this
// project, in any state, which is the set the message is claiming credit for.
// Written with literal brackets and bare ampersands, exactly as wp.org's own
// URLs carry them, because the reviewer recognises that form and pastes it into
// editors that mangle percent-escapes and entities alike.
const FILTERS =
  'filters[translated]=yes&filters[status]=current_or_waiting_or_fuzzy_or_untranslated&filters[user_login]='

// Suffixes this tool appends itself: review writes the repaired catalogue, and
// split writes the numbered parts, in both the shapes it has used. None is part
// of a project's name, and a reviewer who reviewed one part still wants the
// whole project's page.
const OWN_SUFFIX = /(?:-repaired|-(?:part-)?\d+)+$/

/**
 * Core projects, which are neither plugins nor themes and share no shape with
 * them: no branch, and a path that cannot be read out of the export's name.
 * `patterns-core` maps to `patterns/core` and that is the whole rule for it,
 * which is why this is a table of pages someone has actually opened rather
 * than a parse. Splitting the name on its hyphen would produce the right
 * answer here and a wrong one for the next project whose own name holds one.
 *
 * Keyed by the export's name with the locale already taken off. Add an entry
 * when a real URL has been checked in a browser, not before: the cost of
 * being wrong is a contributor sent to a 404 by a message signed in the
 * reviewer's name.
 */
// A Map, since `constructor` is a name that every object has.
const CORE_PROJECTS: ReadonlyMap<string, string> = new Map(Object.entries({
  'patterns-core': 'patterns/core',
  // Checked 2026-12-23.
  'wp-dev': 'wp/dev',
  'wp-dev-admin': 'wp/dev/admin',
  'wp-dev-cc': 'wp/dev/cc',
  'wp-dev-admin-network': 'wp/dev/admin/network',
  'apps-android-dev': 'apps/android/dev',
  'apps-android-release-notes': 'apps/android/release-notes',
  'apps-ios-dev': 'apps/ios/dev',
  'apps-ios-release-notes': 'apps/ios/release-notes',
  'meta-browsehappy': 'meta/browsehappy',
  'meta-forums': 'meta/forums',
  'meta-get-involved': 'meta/get-involved',
  'meta-learn-wordpress': 'meta/learn-wordpress',
  'meta-o2': 'meta/o2',
  'meta-openverse': 'meta/openverse',
  'meta-p2-breathe': 'meta/p2-breathe',
  'meta-pattern-directory': 'meta/pattern-directory',
  'meta-playground': 'meta/playground',
  'meta-plugins-v3': 'meta/plugins-v3',
  'meta-rosetta': 'meta/rosetta',
  'meta-themes': 'meta/themes',
  'meta-wordcamp': 'meta/wordcamp',
  'meta-wordpress-org': 'meta/wordpress-org',
  'meta-wp20': 'meta/wp20',
}))

// A plugin export's name after the locale: the slug, then the sub-project.
const PLUGIN_EXPORT = /^wp-plugins-(.+)-(dev-readme|stable-readme|dev|stable)$/

/**
 * The export's name with this tool's own suffixes and the locale taken off,
 * or undefined when the name does not end in the run's locale and so has not
 * been understood.
 */
function projectBody(file: string, locale: string): string | undefined {
  const name = basename(file).replace(/\.po$/i, '').replace(OWN_SUFFIX, '')
  // A file name cannot hold the slash of nl/formal, so it is written nl-formal.
  const suffix = `-${localeFileTag(locale)}`
  if (!name.toLowerCase().endsWith(suffix.toLowerCase())) return undefined
  return name.slice(0, -suffix.length)
}

/**
 * Which plugin a reviewed export belongs to, and whether it is the code or
 * the readme. A batch uses it to find the two halves of one plugin request,
 * which go back to one requester in one reply. Themes and core have no
 * readme sub-project, so they are undefined, as is a name this cannot read.
 */
export function pluginPart(file: string, locale: string, projectPath?: string): { slug: string; part: 'code' | 'readme' } | undefined {
  const [type, slug, branch] = (projectPath ?? projectPathOf(file, locale))?.split('/') ?? []
  if (type !== 'wp-plugins' || slug === undefined || branch === undefined) return undefined
  return { slug, part: branch.endsWith('-readme') ? 'readme' : 'code' }
}

/**
 * The project path read back out of the name GlotPress gave its own export, or
 * undefined.
 *
 * A plugin's name carries a branch and a theme's does not, and neither slug can
 * be told from the locale by shape alone, since both may hold any number of
 * hyphens: twenty-twenty-four-pt-br splits either way. The run's own locale is
 * what settles it, which is why this takes one and insists the file agrees
 * with it. Where they disagree the name has not been understood at all, and
 * the slug taken from it would be wrong too.
 *
 * Core projects take none of that and are looked up by name instead. Anything
 * in neither camp is undefined, which is the honest answer for a name this has
 * never been shown the page for.
 *
 * Anybody can name a file, and the path goes into the HTML of a post, so a name
 * with more in it than a path has is not understood either.
 */
function projectPathOf(file: string, locale: string): string | undefined {
  const body = projectBody(file, locale)
  if (body === undefined) return undefined
  const plugin = PLUGIN_EXPORT.exec(body)
  const theme = /^wp-themes-(.+)$/.exec(body)
  const path = plugin ? `wp-plugins/${plugin[1]!}/${plugin[2]!}` : theme ? `wp-themes/${theme[1]!}` : CORE_PROJECTS.get(body)
  return path !== undefined && isProjectPath(path) ? path : undefined
}

/**
 * The translations page the message should link to, or undefined.
 *
 * `projectPath` is the one in the file's own header (readProjectPath), which
 * polyglots wrote when it fetched the file and which outlives a new name.
 * Without it the file's name has to say it. An empty username is undefined too:
 * an unfiltered page would show the whole project's translations and claim them
 * as the reviewer's own work.
 */
export function translationsUrl(file: string, locale: string, username: string, projectPath?: string): string | undefined {
  const path = projectPath ?? projectPathOf(file, locale)
  if (!username || path === undefined) return undefined
  const { slug, set } = splitLocale(locale)
  return `${WPORG_BASE}/${path}/${slug}/${set}/?${FILTERS}${username}`
}

export interface ReportInput {
  repaired: number
  byGroup: Record<string, number>
  // Where the reviewed catalogue came from, and the locale it was reviewed in.
  // These only feed the link, so they are optional: a caller that cannot say
  // gets the sentence without one.
  file?: string
  locale?: string
  projectPath?: string
}

const urlOf = ({ file, locale, projectPath }: ReportInput, username: string): string | undefined =>
  file === undefined || locale === undefined ? undefined : translationsUrl(file, locale, username, projectPath)

/** Why a message has no link: the reviewer's user name is not set, or nothing says which project the file is from. */
export type NoLinkReason = 'user' | 'project'

/**
 * What the message of this review lacks for its link. Undefined when it has one,
 * and when there is no message. The project comes first: without it, setting the
 * user name would bring no link either.
 */
export function noLinkReason(input: ReportInput, username = ''): NoLinkReason | undefined {
  if (input.repaired <= 0 || urlOf(input, username) !== undefined) return undefined
  return urlOf(input, 'anybody') === undefined ? 'project' : 'user'
}

/** The same in words, for the terminal. `of` names the file, where there are several. */
export function noLinkLine(reason: NoLinkReason, of?: string): string {
  const why =
    reason === 'user'
      ? 'your WordPress.org user name is not set. Set it with: polyglots config set wporgUsername <name>'
      : 'polyglots cannot tell which WordPress.org project the file is from.'
  return `A link is left out of the message${of === undefined ? '' : ` (${of})`}: ${why}`
}

/**
 * The message, or undefined when there is nothing to report.
 *
 * `They included …` rather than `There were …` on purpose: the verb in the
 * second form has to agree with whatever the run happened to produce, and the
 * list changes shape from one run to the next. This form agrees with `they`,
 * which is always the entries, so the sentence stays grammatical whether one
 * group fired or all three.
 */
export function buildReport(input: ReportInput, username = ''): string | undefined {
  const { repaired, byGroup } = input
  if (repaired <= 0) return undefined

  const href = urlOf(input, username)
  const link = href === undefined ? '' : `, which you can see <a href="${href}">here</a>`
  const opening = `I fixed ${repaired} ${repaired === 1 ? 'entry' : 'entries'}${link}.`

  return opening + breakdown(byGroup, repaired)
}

// The sentence after the opening, or nothing when no group was counted.
// `cap` is the total the opening claimed, for roundCount.
function breakdown(byGroup: Record<string, number>, cap: number): string {
  const named: string[] = []
  for (const group of REPORT_GROUPS) {
    const n = byGroup[group.key] ?? 0
    if (n <= 0) continue
    named.push(`${roundCount(n, cap)} ${n === 1 ? group.singular : group.plural}`)
  }
  const other = byGroup[OTHER_GROUP] ?? 0

  if (named.length === 0) return other > 0 ? ' They were a mix of smaller issues.' : ''
  const tail = other > 0 ? ', plus a few smaller ones' : ''
  return ` They included ${series(named)}${tail}.`
}

/**
 * The message for a plugin's code and its readme reviewed in one batch, which
 * answer one request and so get one reply.
 *
 * One count per project rather than a total: the requester opens each link
 * and finds that many of the reviewer's entries there, so a total would match
 * neither page. The groups are summed from the exact counts and rounded once,
 * against the summed total. Adding two already rounded counts is how a hand
 * merge printed "~19", a figure that is neither exact nor a multiple of five.
 *
 * When one side fixed nothing there is nothing to say about its page, so the
 * message is the other side's own, as a review of that file alone wrote it.
 */
export function buildPairReport(a: ReportInput, b: ReportInput, username = ''): string | undefined {
  const isReadme = (r: ReportInput) =>
    r.file !== undefined && r.locale !== undefined && pluginPart(r.file, r.locale, r.projectPath)?.part === 'readme'
  const [code, readme] = isReadme(a) ? [b, a] : [a, b]
  if (code.repaired <= 0) return buildReport(readme, username)
  if (readme.repaired <= 0) return buildReport(code, username)

  const named = (r: ReportInput, name: string) => {
    const href = urlOf(r, username)
    return href === undefined ? `the ${name}` : `<a href="${href}">${name}</a>`
  }
  const opening =
    `I fixed ${code.repaired} ${code.repaired === 1 ? 'entry' : 'entries'} in ${named(code, 'plugin')}` +
    ` and another ${readme.repaired} in ${named(readme, 'readme')}.`
  const summed: Record<string, number> = { ...code.byGroup }
  for (const [key, n] of Object.entries(readme.byGroup)) summed[key] = (summed[key] ?? 0) + n
  return opening + breakdown(summed, code.repaired + readme.repaired)
}
