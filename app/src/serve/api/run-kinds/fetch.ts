import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { MAX_PARALLEL } from '../../../commands/batch.js'
import { exportFileName, projectInput } from '../../../commands/fetch.js'
import { outputPath } from '../../../commands/review.js'
import { isPathType, type ProjectRef, type ProjectType } from '../../../wporg/projects.js'
import type { FetchGet } from '../../api-types.js'
import { ApiError } from '../../router.js'
import { engineFlag } from '../draft-engines.js'
import { projectsOf } from '../project-ids.js'
import { getOf, localeOf } from '../projects.js'
import { choice } from './choices.js'
import type { RunKind } from './index.js'

// Owner: Fetch, and Translate.

/**
 * The names that the exports of a project can have. Which of them it will be is
 * known after the lookup: a name alone can be a theme or a plugin, and a plugin
 * is fetched from the branch with more to do. A release of WordPress brings its
 * parts, and only the lookup names those: a `*` stands for them (heldBy in
 * src/serve/jobs.ts).
 */
function exportsOf(ref: ProjectRef, locale: string, get: FetchGet): string[] {
  const types: ProjectType[] = ref.type === undefined ? ['wp-themes', 'wp-plugins'] : [ref.type]
  return types.flatMap((type) => {
    const branches = type !== 'wp-plugins' || isPathType(type) ? [undefined] : ref.branch === undefined ? ['dev', 'stable', 'dev-readme', 'stable-readme'] : [ref.branch]
    const slugs = type === 'wp' && !ref.slug.includes('/') ? [ref.slug, `${ref.slug}/*`] : [ref.slug]
    return slugs.flatMap((slug) =>
      branches.map((branch) => exportFileName({ input: '', state: 'ready', type, slug, count: 0, ...(branch === undefined ? {} : { branch }) }, locale, get)),
    )
  })
}

export const fetch: RunKind = async (body, services) => {
  const get = getOf(body.get)
  const readme = choice(body, 'readme', true)
  const fresh = choice(body, 'fresh')
  const noAi = choice(body, 'noAi')
  const parallel = body.parallel ?? 1
  if (!Number.isInteger(parallel) || (parallel as number) < 1 || (parallel as number) > MAX_PARALLEL) {
    throw new ApiError(400, `The number of projects at a time must be from 1 to ${MAX_PARALLEL}.`)
  }
  const refs = projectsOf(services, body.projectIds)
  const locale = localeOf(services)
  // A review asks no engine, so nothing is said of one that is not set up.
  const engine = get === 'untranslated' ? await engineFlag(body.engine, services) : []
  const names = refs.map(projectInput)
  // As the ids of the files have it: a link in the way would be another path.
  const folder = realpathSync.native(services.workingFolder())
  const exports = refs.flatMap((ref) => exportsOf(ref, locale, get)).map((name) => join(folder, name))
  return {
    args: [
      ...names, '--get', get,
      ...(readme ? [] : ['--no-readme']),
      ...(fresh ? ['--fresh'] : []),
      ...(noAi && get === 'waiting' ? ['--no-ai'] : []),
      ...engine,
      ...(parallel === 1 ? [] : ['--parallel', String(parallel)]),
    ],
    files: [],
    writes: exports.flatMap((file) => (get === 'waiting' ? [file, outputPath(file, {}), outputPath(file, { noAi: true })] : [file])),
    title: names.length === 1 ? names[0]! : `${names[0]} and ${names.length - 1} more`,
  }
}
