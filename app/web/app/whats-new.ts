import { useCallback, useEffect, useState } from 'react'
import type { WhatsNewAnswer } from '../../src/serve/api-types.js'
import { withQuery } from '../lib/api.js'
import { onStoredElsewhere, readStored, store } from '../lib/stored.js'
import { useApi } from '../lib/use-api.js'
import type { UseNotice } from './notices.js'
import { strings } from './strings.js'

// What an update has brought, once, in the lines of the terminal app. The
// terminal app counts them as read when it has drawn them, since nothing there
// can be closed. Here a window can open behind others, so they stay until the
// person closes them.
//
// The browser remembers the version, and not the server: the terminal app
// keeps its own, and lines that were read in one of the two may still be news
// in the other, where they stand beside what they are about.

export const SEEN_KEY = 'polyglots-whats-new'

// As many as the terminal app shows. Who comes from a much older version would
// have a page of them above every screen.
const MOST = 3

export const useWhatsNew: UseNotice = () => {
  // In the state as well, for a browser that keeps nothing.
  const [seen, setSeen] = useState(() => readStored(SEEN_KEY))
  const { data } = useApi<WhatsNewAnswer>(withQuery('/api/system/whats-new', { seen: seen ?? undefined }))
  const next = data?.seen
  const isNothing = data?.news.length === 0

  const read = useCallback((version: string) => {
    store(SEEN_KEY, version)
    setSeen(version)
  }, [])
  // With nothing to tell, the next update is counted from this version on.
  useEffect(() => {
    if (isNothing && next !== undefined && next !== seen) read(next)
  }, [isNothing, next, seen, read])
  useEffect(() => onStoredElsewhere(SEEN_KEY, setSeen), [])

  if (data === undefined || isNothing) return undefined
  // Also for the lines of one version, when a patch with none came after it:
  // the title has the version that runs.
  const areNamed = data.news.length > 1 || data.news[0]!.version !== data.seen
  const lines = data.news.flatMap(({ version, items }) => items.map((item) => (areNamed ? strings.newIn(version, item) : item)))
  const more = lines.length - MOST
  return {
    // Done, and in the colour for that. In the one of "is out", with the same
    // number, it was taken for that and nearly closed unread.
    title: strings.whatsNewIn(data.seen),
    tone: 'success',
    text: more > 0 ? [...lines.slice(0, MOST), strings.moreNews(more)] : lines,
    ...(more > 0 ? { action: { label: strings.allReleases, href: data.releases } } : {}),
    onDismiss: () => read(data.seen),
  }
}
