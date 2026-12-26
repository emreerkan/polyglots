import { z } from 'zod'
import { parseHtml, textOf } from './html.js'
import type { HttpGet } from './http.js'
import type { DirectoryType, ProjectType } from './projects.js'

// The plugin and theme directories' own search. translate.wordpress.org has no
// search to ask, and the directories know every project it has for the two.

/** A project a search found, with the path a line of Fetch takes. */
export interface FoundProject {
  path: string
  type: ProjectType
  slug: string
  name: string
  installs?: number
}

const KIND: Record<DirectoryType, 'plugins' | 'themes'> = { 'wp-plugins': 'plugins', 'wp-themes': 'themes' }

// More than the rows a screen shows, for the ones it leaves out because they
// are on the list already. A few rows more cost nothing beside the request.
const ASKED: Record<DirectoryType, number> = { 'wp-plugins': 20, 'wp-themes': 10 }

// Someone is looking at the field. A directory that has not answered by now is
// reported, and the rest of the results are shown without it.
const TIMEOUT_MS = 5_000

// Left out of the answer, which is otherwise the whole readme of each plugin.
const UNUSED_FIELDS = ['description', 'short_description', 'sections', 'icons', 'ratings', 'tags', 'versions', 'screenshots']

export function directoryUrl(type: DirectoryType, text: string): string {
  const kind = KIND[type]
  const url = new URL(`https://api.wordpress.org/${kind}/info/1.2/`)
  url.searchParams.set('action', `query_${kind}`)
  url.searchParams.set('request[search]', text)
  url.searchParams.set('request[per_page]', String(ASKED[type]))
  // Themes leave this one out unless it is asked for.
  url.searchParams.set('request[fields][active_installs]', '1')
  for (const field of UNUSED_FIELDS) url.searchParams.set(`request[fields][${field}]`, '0')
  return url.href
}

// Names are written by whoever published the plugin, and are drawn in a
// terminal: entities are decoded and tags dropped, then control characters,
// which could move the cursor, and the marks that reverse the text after them.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g
const plainName = (html: string): string => textOf(parseHtml(html)).replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim()

const row = z.object({
  slug: z.string().regex(/^[^\s/?#]+$/),
  name: z.string(),
  active_installs: z.number().int().nonnegative().optional(),
})

/** What the directory finds for the text, in its own order. Throws when it did not answer. */
export async function searchDirectory(
  type: DirectoryType,
  text: string,
  opts: { http: HttpGet; signal?: AbortSignal },
): Promise<FoundProject[]> {
  const res = await opts.http(directoryUrl(type, text), { timeoutMs: TIMEOUT_MS, ...(opts.signal ? { signal: opts.signal } : {}) })
  if (res.status !== 200) throw new Error(`api.wordpress.org answered ${res.status}`)
  const rows = (JSON.parse(res.body) as Record<string, unknown> | null)?.[KIND[type]]
  if (!Array.isArray(rows)) throw new Error('api.wordpress.org answered without a list')
  // A row of another shape is passed over: one odd plugin is no reason to hide
  // the others.
  return rows.flatMap((raw): FoundProject[] => {
    const parsed = row.safeParse(raw)
    if (!parsed.success) return []
    const { slug, name, active_installs: installs } = parsed.data
    return [{ path: `${type}/${slug}`, type, slug, name: plainName(name) || slug, ...(installs === undefined ? {} : { installs }) }]
  })
}
