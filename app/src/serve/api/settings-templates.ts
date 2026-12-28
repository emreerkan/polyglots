import { UsageError } from '../../cli/args.js'
import { configuredLocale } from '../../config.js'
import { createTemplate, deleteTemplate, fillTemplate, listTemplates, loadTemplates, saveTemplate, STARTER_NAMES, starterTemplate } from '../../reply/templates.js'
import type { Locale } from '../../types.js'
import type { ReplyTemplate, StarterName, TemplateList, TemplateTextRequest } from '../api-types.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import { readConfig } from '../safe-config.js'
import type { Services } from '../services.js'

// Owner: Settings and About.
// The reply templates of the locale in the settings, as the terminal app has
// them. The name of one becomes the name of a file, so it is never taken as it
// comes: it is one of those that are there, or of the two starters.

// Made up, in the shape of the real thing, as the terminal app's preview has it.
const SAMPLE = {
  username: 'requester',
  results: 'I fixed 3 entries, which you can see <a href="https://translate.wordpress.org/projects/wp-plugins/example/">here</a>. They included ~2 glossary issues.',
}

// Far more than a post takes. A file that was pasted by mistake is not kept.
const MOST_BYTES = 64 * 1024

function listOf(services: Services): TemplateList {
  const locale = configuredLocale(readConfig(services))
  if (locale === undefined) return { templates: [], starters: [] }
  const templates = loadTemplates(locale).map(
    ({ name, text }): ReplyTemplate => ({
      name,
      text,
      isStarter: text === starterTemplate(locale, name),
      clean: fillTemplate(text, { username: SAMPLE.username, repaired: 0, flagged: 0, results: '' }),
      withProblems: fillTemplate(text, { ...SAMPLE, repaired: 3, flagged: 0 }),
    }),
  )
  return { locale, templates, starters: STARTER_NAMES.filter((name) => !templates.some((t) => t.name === name)) }
}

/** The locale of the settings, when it is still the one that the page showed. */
function localeFor(given: unknown, services: Services): Locale {
  const locale = configuredLocale(readConfig(services))
  if (locale === undefined) throw new ApiError(409, 'Choose your locale first.')
  if (given !== locale) throw new ApiError(409, 'Your locale was changed meanwhile. Load the page again to see its templates.')
  return locale
}

const field = (body: unknown, name: keyof TemplateTextRequest): unknown => (body as Partial<TemplateTextRequest> | null | undefined)?.[name]
const noTemplate = () => new ApiError(404, 'There is no such reply template.')

/** Does the work for a template that is there, and answers the list as it is then. */
const forOne =
  (work: (locale: Locale, name: string, ctx: RequestContext) => void, localeOf = ({ body }: RequestContext): unknown => field(body, 'locale')) =>
  (ctx: RequestContext): TemplateList => {
    const { params, services } = ctx
    const locale = localeFor(localeOf(ctx), services)
    const name = listTemplates(locale).find((one) => one === params.name)
    if (name === undefined) throw noTemplate()
    work(locale, name, ctx)
    services.changes.tell('settings')
    return listOf(services)
  }

function create({ params, body, services }: RequestContext): TemplateList {
  const locale = localeFor(field(body, 'locale'), services)
  const name = STARTER_NAMES.find((one: StarterName) => one === params.name)
  if (name === undefined) throw noTemplate()
  try {
    createTemplate(locale, name)
  } catch (err) {
    if (err instanceof UsageError) throw new ApiError(409, 'This template is there already.')
    throw err
  }
  services.changes.tell('settings')
  return listOf(services)
}

export const routes: Route[] = [
  { method: 'GET', path: '/api/settings/templates', handler: ({ services }): TemplateList => listOf(services) },
  { method: 'POST', path: '/api/settings/templates/:name', handler: create },
  {
    method: 'PUT',
    path: '/api/settings/templates/:name',
    handler: forOne((locale, name, { body }) => {
      const text = field(body, 'text')
      if (typeof text !== 'string') throw new ApiError(400, 'There is no text to save.')
      if (Buffer.byteLength(text) > MOST_BYTES) throw new ApiError(413, 'The text is too long for a reply. Make it shorter.')
      saveTemplate(locale, name, text)
    }),
  },
  { method: 'POST', path: '/api/settings/templates/:name/reset', handler: forOne((locale, name) => void saveTemplate(locale, name, starterTemplate(locale, name))) },
  { method: 'DELETE', path: '/api/settings/templates/:name', handler: forOne((locale, name) => void deleteTemplate(locale, name), ({ query }) => query.get('locale')) },
]
