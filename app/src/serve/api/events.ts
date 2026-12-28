import type { ServerResponse } from 'node:http'
import type { StreamMessage } from '../api-types.js'
import type { JobEvent } from '../jobs.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { afterOf, EVENTS_PAGE, jobOf } from './runs.js'

// The one stream each open page has. It has no ids and no retry of its own:
// the page reads it with fetch, because an EventSource cannot send the
// session's header, and asks again itself with the last number it has seen.

// How much may wait for a page that does not read, as one in a computer that
// sleeps. Past it the page is cut off, and gets the rest when it asks again.
const MAX_WAITING_BYTES = 8 * 1024 * 1024

/** Waits until the page has taken what was sent, or has gone. */
function taken(res: ServerResponse): Promise<void> {
  if (!res.writableNeedDrain || res.destroyed) return new Promise((resolve) => setImmediate(resolve))
  return new Promise((resolve) => {
    const go = (): void => {
      res.off('drain', go)
      res.off('close', go)
      resolve()
    }
    res.on('drain', go)
    res.on('close', go)
  })
}

async function stream({ query, res, services, countAsOpenPage }: RequestContext): Promise<void> {
  const { jobs, changes, sessions } = services
  const job = query.get('job') ?? undefined
  if (job !== undefined) jobOf(jobs, job)
  // A number belongs to one job, so alone it says nothing.
  else if (query.has('after')) throw new ApiError(400, 'after needs the job it counts in.')
  let last = afterOf(query) ?? -1

  // The page left before it had an answer. Its close event has passed, and
  // nothing would end what is started below.
  if (res.destroyed) return
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
  // Something at once, so the page knows that it is connected.
  res.write(': polyglots\n\n')
  countAsOpenPage()

  const send = (message: StreamMessage): void => {
    if (res.destroyed) return
    res.write(`data: ${JSON.stringify(message)}\n\n`)
  }
  const sendEvent = (id: string, { seq, event }: JobEvent): void => send({ job: id, seq, event })

  // Until the old events of the job are sent, a new one is not: it is read
  // with them, in its place.
  let caughtUp = job === undefined
  const ends = [
    jobs.subscribe((id, e) => {
      if (!caughtUp || (job !== undefined && id !== job)) return
      sendEvent(id, e)
      if (res.writableLength > MAX_WAITING_BYTES) res.destroy()
    }),
    jobs.onChange(() => send({ changed: 'jobs' })),
    changes.subscribe((what) => send(what === 'stopping' ? { stopping: true } : { changed: what })),
    sessions.onRequestsChange(() => send({ changed: 'session' })),
  ]
  res.once('close', () => ends.forEach((end) => end()))

  while (job !== undefined && !caughtUp && !res.destroyed) {
    const page = jobs.events(job, last, EVENTS_PAGE)
    for (const e of page) {
      last = e.seq
      sendEvent(job, e)
    }
    // In the same turn as the read, so no event falls between the two.
    if (page.length < EVENTS_PAGE) caughtUp = true
    else await taken(res)
  }
}

export const routes: Route[] = [{ method: 'GET', path: '/api/events', handler: stream }]
