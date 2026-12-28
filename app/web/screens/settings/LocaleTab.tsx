import { useMemo } from 'react'
import type { LocalesAnswer, SystemInfo } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { localeOptions } from '../../lib/locale.js'
import { useApi } from '../../lib/use-api.js'
import { Button, Callout, ComboBox, Loaded, Panel } from '../../ui/index.js'
import { strings } from './strings.js'
import { useSaved } from './use-setting.js'

export function LocaleTab() {
  const locales = useApi<LocalesAnswer>('/api/locales', { on: ['settings'] })
  const { data: info } = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  const locale = useSaved<string | undefined>({
    now: locales.data?.current,
    answer: locales.data,
    // The route of the setup, so that both leave the same behind.
    put: (id) => api.put('/api/locale', { locale: id }),
    reload: locales.reload,
  })
  const options = useMemo(() => localeOptions(locales.data?.locales ?? []), [locales.data])
  const steps = info?.setup.steps
  // As in the terminal app, which offers the setup for a new locale. Only what
  // is known to be missing, and only of the locale that is shown.
  const isIncomplete = steps !== undefined && info?.locale === locale.value && locale.value !== undefined && [steps.glossary, steps.memory, steps.rules].includes('missing')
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
      </Panel>
      {isIncomplete && (
        <Callout tone="warn" title={strings.notSetUp} action={<Button href="/setup">{strings.setUp}</Button>}>{strings.notSetUpWhat}</Callout>
      )}
    </>
  )
}
