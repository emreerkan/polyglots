import { useMemo } from 'react'
import type { LocaleOption, SystemInfo } from '../../../src/serve/api-types.js'
import { useApi } from '../../lib/use-api.js'
import { Button, Callout, ComboBox, Loaded, Panel } from '../../ui/index.js'
import { localeOptions } from './locale-options.js'
import { strings } from './strings.js'
import { useSetting, type SettingsProps } from './use-setting.js'

export function LocaleTab(props: SettingsProps) {
  const locales = useApi<LocaleOption[]>('/api/settings/locales')
  const { data: info } = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  const locale = useSetting('defaultLocale', props)
  const options = useMemo(() => localeOptions(locales.data ?? []), [locales.data])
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
