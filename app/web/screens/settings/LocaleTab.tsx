import { useMemo } from 'react'
import type { LocalesAnswer } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { localeOptions } from '../../lib/locale.js'
import { useApi } from '../../lib/use-api.js'
import { OwnParts, PartsStatus, partsStrings, useParts } from '../../locale-parts/index.js'
import { ComboBox, Loaded, Panel } from '../../ui/index.js'
import { strings } from './strings.js'
import { useSaved } from './use-setting.js'

export function LocaleTab() {
  const locales = useApi<LocalesAnswer>('/api/locales', { on: ['settings'] })
  const parts = useParts()
  const locale = useSaved<string | undefined>({
    now: locales.data?.current,
    answer: locales.data,
    // The route of the setup, so that both leave the same behind, and both
    // have the server fetch what the new one lacks.
    put: async (id) => {
      const { locales: all, getting } = await api.put<LocalesAnswer>('/api/locale', { locale: id })
      const name = all.find((one) => one.id === id)?.name
      return getting === undefined || name === undefined ? undefined : partsStrings.getting(getting, name)
    },
    reload: locales.reload,
  })
  const options = useMemo(() => localeOptions(locales.data?.locales ?? []), [locales.data])
  return (
    <>
      <Panel>
        <Loaded from={locales} label={strings.loadingLocales}>
          {() => (
            <ComboBox
              label={strings.locale}
              description={strings.localeWhat}
              placeholder={strings.localePlaceholder}
              options={options}
              value={locale.value ?? null}
              onChange={(id) => {
                if (id !== locale.value) void locale.change(id)
              }}
              error={locale.problem}
            />
          )}
        </Loaded>
        <p>{partsStrings.gets}</p>
      </Panel>
      <PartsStatus from={parts} />
      {parts.data !== undefined && <OwnParts from={parts.data} />}
    </>
  )
}
