import { createContext, useContext, useState } from 'react'
import { DEFAULT_CONFIG } from '../config.js'
import type { PolyglotsConfig } from '../types.js'
import { defaultCommands, type TuiCommands } from './command-list.js'

export { defaultCommands, type ReviewFile, type ReviewFileOptions, type TuiCommands } from './command-list.js'

const CommandsContext = createContext<TuiCommands>(defaultCommands)

export const CommandsProvider = CommandsContext.Provider

export function useCommands(): TuiCommands {
  return useContext(CommandsContext)
}

export interface LoadedConfig {
  config: PolyglotsConfig
  error?: string
}

export function useConfig(): LoadedConfig {
  const commands = useCommands()
  const [loaded] = useState<LoadedConfig>(() => {
    try {
      return { config: commands.loadConfig() }
    } catch (err) {
      return { config: DEFAULT_CONFIG, error: errorMessage(err) }
    }
  })
  return loaded
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
