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
 * A value that is saved as soon as it is changed. The control shows what
 * was chosen at once, since a switch that waits for the server seems stuck,
 * and goes back when the server refuses. What was chosen counts only over the
 * answer it was chosen over: the next one has the last word, whoever made the
 * change. `put` can give the words to say in the place of "Saved."
 */
export function useSaved<V>({ now, answer, put, reload }: { now: V; answer: unknown; put: (value: V) => Promise<unknown>; reload: () => void }) {
  const toast = useToast()
  const [chosen, setChosen] = useState<{ value: V; over: unknown }>()
  const save = useAction(async (value: V) => {
    const said = await put(value)
    toast(typeof said === 'string' ? said : strings.saved, { tone: 'success' })
  })
  return {
    value: chosen !== undefined && chosen.over === answer ? chosen.value : now,
    /** Whether it was saved. */
    async change(value: V): Promise<boolean> {
      // useAction would drop it, and the control would show what was not saved.
      if (save.isPending) return false
      setChosen({ value, over: answer })
      const isSaved = await save.run(value)
      if (isSaved) reload()
      else setChosen(undefined)
      return isSaved
    },
    isPending: save.isPending,
    problem: save.problem,
  }
}

/** One of the settings of PUT /api/settings. */
export const useSetting = <K extends keyof SettingValues>(name: K, { settings, reload }: SettingsProps) =>
  useSaved<SettingValues[K]>({ now: settings[name], answer: settings, put: (value) => api.put('/api/settings', { [name]: value }), reload })
