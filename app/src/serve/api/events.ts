import type { StreamMessage } from '../api-types.js'
import { eventForPage } from '../page-text.js'
import type { RequestContext, Route } from '../router.js'

// The one stream that all the windows of a browser share. It has what is new
// and nothing of before: a page asks GET /api/runs/:id for the events of a run
// that it has not. It has no ids and no retry of its own: the page reads it
// with fetch, because an EventSource cannot send the session's header, and
// asks again itself.

// How much may wait for a page that does not read, as one in a computer that
// sleeps. Past it the page is cut off, and gets the rest when it asks again.
const MAX_WAITING_BYTES = 8 * 1024 * 1024

function stream({ res, services, countAsOpenPage }: RequestContext): void {
  const { jobs, changes, sessions } = services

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
  const ends = [
    jobs.subscribe((id, { seq, event }) => {
      send({ job: id, seq, event: eventForPage(event, jobs.pathsOf(id)) })
      if (res.writableLength > MAX_WAITING_BYTES) res.destroy()
    }),
    jobs.onChange(() => send({ changed: 'jobs' })),
    changes.subscribe((what) => send(what === 'stopping' ? { stopping: true } : { changed: what })),
    sessions.onRequestsChange(() => send({ changed: 'session' })),
  ]
  res.once('close', () => ends.forEach((end) => end()))
}

export const routes: Route[] = [{ method: 'GET', path: '/api/events', handler: stream }]
