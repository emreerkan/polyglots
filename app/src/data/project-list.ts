import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { FoundProject } from '../wporg/directory-search.js'
import { isPathType, type ProjectType } from '../wporg/projects.js'
import type { DataClient } from './download.js'
import { DataError, findProjectList } from './manifest.js'

// projects.json, the list polyglots-data publishes of what translate.wordpress.org
// has beside plugins and themes. The site has no search for these, and walking
// its API takes minutes, so the walk is done there and searched here.

export interface ListedProject {
  path: string
  name: string
  parent?: string | undefined
  // False for a project that only holds others. Absent for core's release
  // branches, which the producer lists without asking about each.
  translatable?: boolean | undefined
  // Absent means active.
  active?: boolean | undefined
}

const shape = z.object({
  projects: z.array(
    z.object({
      path: z.string().min(1),
      name: z.string(),
      parent: z.string().optional(),
      translatable: z.boolean().optional(),
      active: z.boolean().optional(),
    }),
  ),
})

/** Downloads the list, checked against the manifest. Nothing stays on disk. */
export async function loadProjectList(client: DataClient): Promise<ListedProject[]> {
  const entry = findProjectList(await client.manifest())
  const dir = await mkdtemp(join(tmpdir(), 'polyglots-projects-'))
  try {
    const file = await client.download(entry.url, { maxBytes: entry.bytes, sha512: entry.sha512, dir })
    const parsed = shape.safeParse(JSON.parse(await readFile(file, 'utf8')))
    if (!parsed.success) throw new DataError('The project list from polyglots-data is not valid.')
    return parsed.data.projects
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const RELEASE = /^wp\/\d/

// The site's own names assume its page around them: core is "7.2.x -
// Development", and each app has a "Development". Alone in a list of results
// they say nothing, and nobody would type them.
function displayName(project: ListedProject, byPath: ReadonlyMap<string, ListedProject>): string {
  const { path, name } = project
  if (path === 'wp/dev') return `WordPress core (${name})`
  if (path.startsWith('wp/dev/')) return `WordPress core: ${name}`
  if (path.startsWith('wp/')) return `WordPress ${name}`
  const parent = project.parent === undefined ? undefined : byPath.get(project.parent)
  return path.startsWith('apps/') && parent && parent.path !== 'apps' ? `${parent.name}: ${name}` : name
}

/**
 * The listed projects whose name has every word of the text.
 *
 * Core's parts are found by their own name only, since `wp/dev` brings them
 * all. Its release branches need a number in the text: they are two dozen, and
 * "wordpress" would list nothing else.
 */
export function searchProjectList(projects: readonly ListedProject[], text: string): FoundProject[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  const byPath = new Map(projects.map((p) => [p.path, p]))
  const found = projects.flatMap((p): FoundProject[] => {
    const cut = p.path.indexOf('/')
    const type = p.path.slice(0, cut) as ProjectType
    // Only what fetch takes: patterns, bbPress and GlotPress are listed too.
    if (cut === -1 || !isPathType(type) || p.active === false || p.translatable === false) return []
    if (RELEASE.test(p.path) && !words.some((w) => /^\d/.test(w))) return []
    const name = displayName(p, byPath)
    const searched = (p.path.startsWith('wp/dev/') ? p.name : name).toLowerCase()
    return words.every((w) => searched.includes(w)) ? [{ path: p.path, type, slug: p.path.slice(cut + 1), name }] : []
  })
  const first = found.findIndex((p) => p.path === 'wp/dev')
  return first > 0 ? [found[first]!, ...found.slice(0, first), ...found.slice(first + 1)] : found
}
