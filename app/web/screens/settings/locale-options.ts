import type { LocaleOption } from '../../../src/serve/api-types.js'
import { localeName } from '../../lib/locale.js'
import type { Option } from '../../ui/index.js'

/**
 * The locales as a list to choose from: the name each has for itself, with the
 * English one below. Several share a name, as pt and pt-br do, and the field
 * shows the name alone, so those have their id behind it.
 */
export function localeOptions(locales: readonly LocaleOption[]): Option[] {
  const named = locales.map(({ id, name }) => ({ id, own: localeName(id) ?? name, name }))
  const count = new Map<string, number>()
  for (const { own } of named) count.set(own, (count.get(own) ?? 0) + 1)
  return named
    .map(({ id, own, name }) => ({ id, label: count.get(own) === 1 ? own : `${own} (${id})`, description: name }))
    .sort((a, b) => a.description.localeCompare(b.description, 'en'))
}
