import { ApiError, type Route } from '../router.js'

export const routes: Route[] = [
  {
    // For `polyglots serve --stop` and for a newer version that takes over.
    // Not for the page, whose session a stop would end.
    method: 'POST',
    path: '/api/system/stop',
    local: true,
    handler: ({ body, runningJobs, stopServer }) => {
      // The caller looked first, and says which process it saw. That one can
      // have ended since and another have taken the port, perhaps the very
      // version the caller wants to make room for.
      if ((body as { pid?: unknown } | null | undefined)?.pid !== process.pid) {
        throw new ApiError(409, 'Another polyglots has started on this port since. Try again.')
      }
      // A run outlives the server, but nobody would see it end.
      if (runningJobs() > 0) throw new ApiError(409, 'The web interface has a run going. Stop the run or wait for it to end.')
      stopServer()
      return { stopping: true }
    },
  },
]
