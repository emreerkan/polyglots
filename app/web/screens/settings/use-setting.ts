import { useState } from 'react'
import type { Settings, SettingValues } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import type { Loaded } from '../../lib/use-api.js'
import { useToast } from '../../ui/index.js'
import { strings } from './strings.js'

/** What each part of the settings is given: what is set, and the way to ask again. */
export interface SettingsProps {
  settings: Settings
  reload: Loaded<Settings>['reload']
}

/**
 * One setting that is saved as soon as it is changed. The control shows what
 * was chosen at once, since a switch that waits for the server seems stuck,
 * and goes back when the server refuses. What was chosen counts only over the
 * answer it was chosen over: the next one has the last word, whoever made the
 * change.
 */
export function useSetting<K extends keyof SettingValues>(name: K, { settings, reload }: SettingsProps) {
  const toast = useToast()
  const [chosen, setChosen] = useState<{ value: SettingValues[K]; over: Settings }>()
  const save = useAction(async (value: SettingValues[K]) => {
    await api.put('/api/settings', { [name]: value })
    toast(strings.saved, { tone: 'success' })
  })
  return {
    value: chosen?.over === settings ? chosen.value : settings[name],
    /** Whether it was saved. */
    async change(value: SettingValues[K]): Promise<boolean> {
      // useAction would drop it, and the control would show what was not saved.
      if (save.isPending) return false
      setChosen({ value, over: settings })
      const isSaved = await save.run(value)
      if (isSaved) reload()
      else setChosen(undefined)
      return isSaved
    },
    isPending: save.isPending,
    problem: save.problem,
  }
}
