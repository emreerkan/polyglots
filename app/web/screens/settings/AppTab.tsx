import { useState } from 'react'
import type { UsageInfo } from '../../../src/serve/api-types.js'
import { setTheme, THEMES, useTheme } from '../../lib/theme.js'
import { useApi } from '../../lib/use-api.js'
import { Actions, Button, Callout, Dialog, Loaded, Panel, RadioGroup, Switch, TextField } from '../../ui/index.js'
import { SettingSwitch } from './SettingSwitch.js'
import { strings } from './strings.js'
import { useSetting, type SettingsProps } from './use-setting.js'

export function AppTab(props: SettingsProps) {
  const reports = useSetting('problemReports', props)
  return (
    <>
      <Panel title={strings.startTitle}>
        <SettingSwitch {...props} name="startAtSignIn" label={strings.start} description={strings.startWhat} />
        <SettingSwitch {...props} name="updateCheck" label={strings.updates} description={strings.updatesWhat} />
      </Panel>
      <Panel title={strings.lookTitle}>
        {/* Kept in this browser and not in the settings, like the switch in the sidebar, which is the same one. */}
        <RadioGroup label={strings.theme} options={THEMES.map((id) => ({ id, label: strings.themes[id] }))} value={useTheme()} onChange={setTheme} />
      </Panel>
      <Panel title={strings.glossaryTitle}>
        <SettingSwitch {...props} name="autoSyncGlossary" label={strings.autoSync} description={strings.autoSyncWhat} />
      </Panel>
      <Panel title={strings.sharingTitle}>
        <SettingSwitch {...props} name="usageStats" label={strings.usage} description={strings.usageWhat} />
        <Usage />
        <Switch
          label={strings.reports}
          description={strings.reportsWhat}
          error={reports.problem}
          isSelected={reports.value === 'ask'}
          onChange={(isOn) => void reports.change(isOn ? 'ask' : 'never')}
        />
        <SettingSwitch {...props} name="debug" label={strings.debug} description={strings.debugWhat} />
      </Panel>
    </>
  )
}

/** What is sent, for somebody who decides about it: the thing itself, and not a description. */
function Usage() {
  const usage = useApi<UsageInfo>('/api/settings/usage', { on: ['settings'] })
  const [isOpen, setOpen] = useState(false)
  return (
    <>
      {usage.data?.status === 'do-not-track' && <Callout>{strings.usageBlocked}</Callout>}
      <Actions><Button onPress={() => setOpen(true)}>{strings.usageShow}</Button></Actions>
      <Dialog title={strings.usageShow} isOpen={isOpen} onClose={() => setOpen(false)}>
        <Loaded from={usage} label={strings.loadingUsage}>
          {({ payload }) => <TextField label={strings.usagePayload} rows={12} isMono isReadOnly value={payload} />}
        </Loaded>
      </Dialog>
    </>
  )
}
