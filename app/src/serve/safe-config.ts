import { configFile } from '../paths.js'
import type { PolyglotsConfig } from '../types.js'
import { ApiError } from './router.js'
import type { Services } from './services.js'

// The config for a route, with words of its own for one that is broken.
//
// What loadConfig says of a broken file must not reach the page. Node quotes
// the file in it, and a file that somebody has edited by hand can have an API
// key in the place that is quoted. Nor does it reach the server's own log,
// which prints what it is given: an ApiError is an answer and is not reported.
// So the cause is dropped here, and the person is told where to look.

function orBroken<T>(work: () => T): T {
  try {
    return work()
  } catch (err) {
    // The disk said no, which is no mistake of the file's.
    const why = (err as NodeJS.ErrnoException | undefined)?.code === undefined ? 'has a mistake in it' : 'cannot be read'
    throw new ApiError(409, `The file with your settings ${why}: ${configFile()}`)
  }
}

export const readConfig = (services: Pick<Services, 'loadConfig'>): PolyglotsConfig => orBroken(() => services.loadConfig())

export function unsetInConfig(services: Pick<Services, 'loadConfig' | 'unsetConfig'>, key: Parameters<Services['unsetConfig']>[0]): void {
  // Read first, so that what fails after it is the writing, whose words name
  // the file and hold nothing of it.
  readConfig(services)
  services.unsetConfig(key)
}
