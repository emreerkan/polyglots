import type { Route } from '../router.js'
import { routes as system } from './system.js'

/** Every route of the API but health and the session, which startServe adds itself. */
export const routes: Route[] = [...system]
