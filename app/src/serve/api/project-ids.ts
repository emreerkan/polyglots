import { randomBytes } from 'node:crypto'
import { projectInput } from '../../commands/fetch.js'
import type { FoundProject } from '../../wporg/directory-search.js'
import { isPathType, type ProjectRef } from '../../wporg/projects.js'
import type { ProjectInfo } from '../api-types.js'
import { ApiError } from '../router.js'
import type { Services } from '../services.js'

// The projects that the page can name, and the ids it names them by.
//
// A project goes into the command line of a fetch, and the page never sends a
// word of one. It sends what a person typed to a route that reads it as a
// project, checks every part, and gives back an id. What the command line gets
// is written anew from the parts.

// Longer than any slug of WordPress.org, and far below what a command line takes.
const MAX_PATH = 200
/** The most projects of one request. The lookups alone take minutes for so many. */
export const MAX_PROJECTS = 100

// A letter, a digit or `_` first: so none reads as a flag, nor as `..`. The
// slugs that are not in Latin letters have percent signs, and only for bytes
// above ASCII: `%2e%2e` is `..` to a server, and the address would lead out of
// the projects.
const SEGMENT = /^(?:[\p{L}\p{N}_]|%[89a-f][0-9a-f])(?:[\p{L}\p{M}\p{N}_.-]|%[89a-f][0-9a-f])*$/iu
const BRANCHES: ReadonlyArray<string | undefined> = [undefined, 'dev', 'stable', 'dev-readme', 'stable-readme']
const KINDS = { 'wp-plugins': 'plugin', 'wp-themes': 'theme', wp: 'core', meta: 'meta', apps: 'app' } as const

export const isProject = (ref: ProjectRef): boolean =>
  projectInput(ref).length <= MAX_PATH &&
  BRANCHES.includes(ref.branch) &&
  // Only core, meta and app projects have more than a name.
  (isPathType(ref.type) || !ref.slug.includes('/')) &&
  ref.slug.split('/').every((part) => SEGMENT.test(part))

interface Known {
  refs: Map<string, ProjectRef>
  ids: Map<string, string>
}

/** As many projects have an id. A search gives out a dozen, so this is hundreds of searches, and a page that is left open holds a few. */
export const MAX_KNOWN = 5000

// For as long as the server is there, as the ids of the files are, up to
// MAX_KNOWN. By the services, since each server has its own.
const known = new WeakMap<Services, Known>()

const knownTo = (services: Services): Known => {
  const has = known.get(services) ?? { refs: new Map(), ids: new Map() }
  known.set(services, has)
  return has
}

/** Puts it last, so what goes first is what nobody has used for the longest. */
function touch(refs: Known['refs'], id: string, ref: ProjectRef): void {
  refs.delete(id)
  refs.set(id, ref)
}

/** Gives the page an id for a project that isProject says is one. */
export function issueProject(services: Services, ref: ProjectRef, found?: Pick<FoundProject, 'name' | 'installs'>): ProjectInfo {
  const { refs, ids } = knownTo(services)
  const path = projectInput(ref)
  const id = ids.get(path) ?? randomBytes(12).toString('base64url')
  ids.set(path, id)
  touch(refs, id, ref)
  for (const [oldest, old] of refs) {
    if (refs.size <= MAX_KNOWN) break
    refs.delete(oldest)
    ids.delete(projectInput(old))
  }
  return {
    id,
    path,
    kind: ref.type === undefined ? 'unknown' : KINDS[ref.type],
    ...(found === undefined ? {} : { name: found.name, ...(found.installs === undefined ? {} : { installs: found.installs }) }),
  }
}

/** Those that a search found, without the ones that no fetch could take. */
export const issueFound = (services: Services, found: readonly FoundProject[]): ProjectInfo[] =>
  found.map((one) => ({ ref: { type: one.type, slug: one.slug }, one })).filter(({ ref }) => isProject(ref)).map(({ ref, one }) => issueProject(services, ref, one))

/** The project of an id, or undefined for one that this server did not give out. */
export function projectOf(services: Services, id: string): ProjectRef | undefined {
  const { refs } = knownTo(services)
  const ref = refs.get(id)
  if (ref !== undefined) touch(refs, id, ref)
  return ref
}

/** The projects of a request, each once. */
export function projectsOf(services: Services, ids: unknown): ProjectRef[] {
  if (!Array.isArray(ids) || ids.length === 0) throw new ApiError(400, 'Choose at least one project.')
  if (ids.length > MAX_PROJECTS) throw new ApiError(400, `Choose no more than ${MAX_PROJECTS} projects at a time.`)
  return [...new Set<unknown>(ids)].map((id) => {
    const ref = typeof id === 'string' ? projectOf(services, id) : undefined
    if (ref === undefined) throw new ApiError(404, 'No such project. Add it again.')
    return ref
  })
}
