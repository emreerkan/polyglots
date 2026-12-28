import type { SettingValues } from '../../../src/serve/api-types.js'
import { Switch } from '../../ui/index.js'
import { useSetting, type SettingsProps } from './use-setting.js'

type SwitchName = { [K in keyof SettingValues]: SettingValues[K] extends boolean ? K : never }[keyof SettingValues]

/** A setting that is on or off. */
export function SettingSwitch({ name, label, description, ...rest }: SettingsProps & { name: SwitchName; label: string; description: string }) {
  const { value, change, problem } = useSetting(name, rest)
  return <Switch label={label} description={description} error={problem} isSelected={value === true} onChange={(isOn) => void change(isOn)} />
}
