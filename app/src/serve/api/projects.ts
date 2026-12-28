import type { ServerResponse } from 'node:http'
import type { Resolution } from '../../commands/fetch.js'
import { projectInput } from '../../commands/fetch.js'
import { arrangeResults, searchKey, suggestProjects } from '../../commands/project-search.js'
import { configuredLocale } from '../../config.js'
import { parseProjectLines } from '../../wporg/projects.js'
import type { FetchGet, ProjectSearchAnswer, ProjectsAnswer, ProjectWork } from '../api-types.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'
import { draftEngineRoutes } from './draft-engines.js'
import { isProject, issueFound, issueProject, MAX_PROJECTS, projectOf, projectsOf } from './project-ids.js'

// Owner: Fetch, and Translate.
// The search for projects and the waiting lists.
// It is registered in index.ts already, so that work needs no other file here.

const fieldsOf = (body: unknown): Record<string, unknown> => (typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {})

/** Aborts when the page does not wait for the answer any more. Without it, requests to WordPress.org would go on for nobody. */
function untilGone(res: ServerResponse): AbortSignal {
  const leaving = new AbortController()
  res.once('close', () => leaving.abort(new ApiError(400, 'The request ended early.')))
  return leaving.signal
}

export function getOf(value: unknown): FetchGet {
  if (value === 'waiting' || value === 'untranslated') return value
  throw new ApiError(400, 'What to get must be waiting or untranslated.')
}

/** The locale that every lookup is about. */
export function localeOf(services: Services): string {
  const locale = configuredLocale(readConfig(services))
  if (locale === undefined) throw new ApiError(409, 'Choose your locale first, in the setup.')
  return locale
}

async function search({ query, res, services }: RequestContext): Promise<ProjectSearchAnswer> {
  const text = query.get('text') ?? ''
  if (text.length > MAX_SEARCH) throw new ApiError(400, `Search for a name of no more than ${MAX_SEARCH} letters.`)
  const key = searchKey(text)
  if (key === undefined) return { projects: [], isListed: false, failed: [] }
  const chosen = (query.get('chosen') ?? '').split(',').flatMap((id) => projectOf(services, id) ?? [])
  const results = services.projectSearch.kept(key) ?? (await services.projectSearch.search(key, untilGone(res)))
  const { rows, onList } = arrangeResults(text, results, chosen)
  return { projects: issueFound(services, rows), isListed: onList, failed: results.failed }
}

function add({ body, services }: RequestContext): ProjectsAnswer {
  const { text } = fieldsOf(body)
  const refs = typeof text === 'string' ? parseProjectLines(text) : []
  if (refs.length === 0) throw new ApiError(400, 'Type a name, or paste an address of translate.wordpress.org.')
  if (refs.length > MAX_PROJECTS) throw new ApiError(400, `Add no more than ${MAX_PROJECTS} projects at a time.`)
  return {
    projects: refs.filter(isProject).map((ref) => issueProject(services, ref)),
    unknown: refs.filter((ref) => !isProject(ref)).map((ref) => projectInput(ref).slice(0, 200)),
  }
}

// Longer than the name of any project.
const MAX_SEARCH = 100

/** In fixed words: the reason itself can have the address that was asked and the beginning of whatever answered. */
const unreachable = (reason: string): string =>
  reason.startsWith('rate limited') ? 'translate.wordpress.org asks to slow down. Try it again in a few minutes.' : 'translate.wordpress.org gave no usable answer. Try it again later.'

const foundOf = (r: Resolution): ProjectWork['found'][number] => {
  if (r.state === 'ready') return { path: r.input, state: 'ready', count: r.count }
  if (r.state === 'unreachable') return { path: r.input, state: 'unreachable', reason: unreachable(r.reason) }
  return { path: r.input, state: r.state === 'empty' ? 'nothing' : 'not-found' }
}

/** What the terminal app shows between the list and the options: what a fetch would find, before anything is paid for. */
async function check({ body, res, services }: RequestContext): Promise<ProjectWork[]> {
  const { projectIds, get, readme = true } = fieldsOf(body)
  const status = getOf(get)
  if (typeof readme !== 'boolean') throw new ApiError(400, 'readme must be true or false.')
  const refs = projectsOf(services, projectIds)
  const locale = localeOf(services)
  const signal = untilGone(res)
  return services.busy.while(async () => {
    const found = new Map<string, Resolution[]>()
    const resolutions = await services.resolveProjects(refs, {
      locale,
      status,
      readme,
      signal,
      onProgress: (e) => {
        if (e.state === 'checked') found.set(e.input, e.results)
      },
    })
    const suggested = await suggestProjects(resolutions, services.projectSearch, signal)
    return refs.map((ref) => {
      const { id, path } = issueProject(services, ref)
      return { id, found: (found.get(path) ?? []).map(foundOf), suggestions: issueFound(services, suggested.get(path) ?? []) }
    })
  })
}

export const routes: Route[] = [
  { method: 'GET', path: '/api/projects/search', handler: search },
  { method: 'POST', path: '/api/projects', handler: add },
  { method: 'POST', path: '/api/projects/check', handler: check },
  ...draftEngineRoutes,
]
