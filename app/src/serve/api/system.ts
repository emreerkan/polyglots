import { ApiError, type Route } from '../router.js'

export const routes: Route[] = [
  {
    // For `polyglots serve --stop` and for a newer version that takes over.
    // Not for the page, whose session a stop would end.
    method: 'POST',
    path: '/api/system/stop',
    local: true,
    handler: ({ runningJobs, stopServer }) => {
      // A run outlives the server, but nobody would see it end.
      if (runningJobs() > 0) throw new ApiError(409, 'The web interface has a run going. Stop the run or wait for it to end.')
      stopServer()
      return { stopping: true }
    },
  },
]
