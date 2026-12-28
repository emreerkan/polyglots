import type { Route } from '../router.js'
import { routes as events } from './events.js'
import { routes as files } from './files.js'
import { routes as glossary } from './glossary.js'
import { routes as locales } from './locales.js'
import { routes as projects } from './projects.js'
import { routes as reports } from './reports.js'
import { routes as runs } from './runs.js'
import { routes as settings } from './settings.js'
import { routes as setup } from './setup.js'
import { routes as stats } from './stats.js'
import { routes as system } from './system.js'

/** Every route of the API but health and the session, which startServe adds itself. */
export const routes: Route[] = [
  ...system,
  ...files,
  ...runs,
  ...reports,
  ...events,
  ...setup,
  ...projects,
  ...settings,
  ...locales,
  ...glossary,
  ...stats,
]
